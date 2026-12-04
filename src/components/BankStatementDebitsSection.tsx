'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Upload, FileSpreadsheet, FileText, Search, Calendar, CheckCircle2,
  AlertTriangle, Trash2, Edit3, Check, X, RotateCw, ArrowDownRight,
  ArrowUpRight, History, ShieldCheck, Filter, ExternalLink, Info,
  Landmark, TrendingDown, Layers, Eye, ArrowUpDown, ArrowUp, ArrowDown,
  ChevronLeft, ChevronRight
} from 'lucide-react';
import {
  ALL_MONTHS,
  AVAILABLE_YEARS,
  getEATISODate,
  getEATCurrentMonthName,
  getEATCurrentYear,
  matchesMonthAndYear,
} from '@/lib/dateUtils';
import { exportBankDebitsPDF } from '@/lib/depositPdfExporter';

export interface BankStatementImportRecord {
  id: string;
  fileName: string;
  fileType: string;
  fileHash: string;
  fileSize: number;
  fileUrl?: string | null;
  bankAccount?: string | null;
  statementPeriod?: string | null;
  openingBalance?: number | null;
  closingBalance?: number | null;
  totalRowsExtracted: number;
  approvedCount: number;
  excludedCount: number;
  debitCount: number;
  creditCount: number;
  totalDebitAmount: number;
  totalCreditAmount: number;
  status: string;
  importedBy: string;
  importedByEmail?: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface BankStatementTxnRecord {
  id: string;
  importId: string;
  statementOrder?: number;
  transactionDate: string;
  transactionDateStr: string;
  valueDateStr?: string | null;
  description: string;
  reference?: string | null;
  transactionType: 'DEBIT' | 'CREDIT';
  debitAmount: number;
  creditAmount: number;
  balanceAfter?: number | null;
  bankAccount?: string | null;
  statementPeriod?: string | null;
  dedupFingerprint: string;
  status: string;
  reconciliationStatus: string;
  matchedDepositId?: number | null;
  matchedDepositRef?: string | null;
  reconciledAt?: string | null;
  reconciledBy?: string | null;
  reconciliationNotes?: string | null;
  notes?: string | null;
  createdBy: string;
  createdAt: string;
  statementImport?: {
    id: string;
    fileName: string;
    fileType: string;
    fileUrl?: string | null;
    importedBy: string;
    createdAt: string;
  };
}

export interface BankStatementMetrics {
  totalBankDebits: number;
  totalBankCredits: number;
  dailyDebits: number;
  monthlyDebits: number;
  yearlyDebits: number;
  debitCount: number;
  creditCount: number;
  reconciledCreditsCount: number;
  unmatchedCreditsCount: number;
  importCount: number;
}

interface ParsedPreviewRow {
  tempId: string;
  statementOrder?: number;
  transactionDateStr: string;
  valueDateStr?: string | null;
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
}

interface ParsedPreviewState {
  fileName: string;
  fileType: string;
  fileHash: string;
  fileSize: number;
  fileUrl?: string | null;
  bankAccount: string | null;
  statementPeriod: string | null;
  openingBalance?: number | null;
  closingBalance?: number | null;
  isDuplicateFile: boolean;
  existingImport: any | null;
  dbDuplicateCount: number;
  warnings: string[];
  transactions: ParsedPreviewRow[];
}

interface Props {
  imports: BankStatementImportRecord[];
  transactions: BankStatementTxnRecord[];
  metrics: BankStatementMetrics;
  breakdowns: {
    daily: Array<{ date: string; debitTotal: number; debitCount: number; creditTotal: number }>;
    monthly: Array<{ monthKey: string; debitTotal: number; debitCount: number; creditTotal: number }>;
    yearly: Array<{ year: number; debitTotal: number; debitCount: number; creditTotal: number }>;
  };
  isLoading: boolean;
  selectedCurrency?: string;
  onRefresh: () => Promise<void>;
}

const fmtCurrency = (val: number, cur = 'KES') =>
  `${cur} ${Number(val || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Parses actual transaction date into a numeric UTC epoch timestamp (never alphabetical string sorting).
 */
function parseTxnDateTimestamp(dateStr?: string | null, isoFallback?: string | null): number {
  const s = (dateStr || '').trim();
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    return Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
  }
  const parsed = new Date(isoFallback || s || 0).getTime();
  return isNaN(parsed) ? 0 : parsed;
}

export default function BankStatementDebitsSection({
  imports,
  transactions,
  metrics,
  breakdowns,
  isLoading,
  selectedCurrency = 'KES',
  onRefresh,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Upload & Parse state
  const [uploadBankAccount, setUploadBankAccount] = useState('Equity Bank Kenya • A/C 1760287177880');
  const [uploadStatementPeriod, setUploadStatementPeriod] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [isSavingImport, setIsSavingImport] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [preview, setPreview] = useState<ParsedPreviewState | null>(null);
  const [previewFilter, setPreviewFilter] = useState<'ALL' | 'DEBIT' | 'CREDIT' | 'DUPLICATES'>('ALL');
  const [editingPreviewId, setEditingPreviewId] = useState<string | null>(null);

  // Saved Table Filters, Chronological Sorting (Default: Oldest to Newest) & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [filterExactDate, setFilterExactDate] = useState('');
  const [filterMonth, setFilterMonth] = useState<string>('All');
  const [filterYear, setFilterYear] = useState<number | string>('All');
  const [filterType, setFilterType] = useState<'DEBIT' | 'CREDIT' | 'ALL'>('ALL');
  const [filterImportId, setFilterImportId] = useState<string>('All');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [pageSize, setPageSize] = useState<number>(25);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [showImportHistory, setShowImportHistory] = useState(false);
  const [showPeriodBreakdown, setShowPeriodBreakdown] = useState<'none' | 'daily' | 'monthly' | 'yearly'>('none');

  // Reset to page 1 whenever filters, search, sort order, or page size changes
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterExactDate, filterMonth, filterYear, filterType, filterImportId, sortOrder, pageSize]);

  // Edit Saved Transaction Modal
  const [editingTxn, setEditingTxn] = useState<BankStatementTxnRecord | null>(null);
  const [editForm, setEditForm] = useState({
    transactionDateStr: '',
    valueDateStr: '',
    description: '',
    reference: '',
    transactionType: 'DEBIT' as 'DEBIT' | 'CREDIT',
    amount: '',
    balanceAfter: '',
    bankAccount: '',
    statementPeriod: '',
    notes: '',
  });
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);

  // Handle File Selection & Parse
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setStatusBanner(null);
    setPreview(null);

    try {
      setIsParsing(true);
      const fd = new FormData();
      fd.append('file', file);
      if (uploadBankAccount.trim()) fd.append('bankAccount', uploadBankAccount.trim());
      if (uploadStatementPeriod.trim()) fd.append('statementPeriod', uploadStatementPeriod.trim());

      const res = await fetch('/api/deposits/bank-statements/parse', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setParseError(json.error || 'Failed to parse bank statement.');
        return;
      }

      // Ensure preview transactions are sorted chronologically Oldest to Newest while preserving statementOrder
      if (json.data?.transactions && Array.isArray(json.data.transactions)) {
        json.data.transactions = [...json.data.transactions].sort((a: ParsedPreviewRow, b: ParsedPreviewRow) => {
          const diff = parseTxnDateTimestamp(a.transactionDateStr) - parseTxnDateTimestamp(b.transactionDateStr);
          if (diff !== 0) return diff;
          return (a.statementOrder ?? 0) - (b.statementOrder ?? 0);
        });
      }

      setPreview(json.data);
      setPreviewFilter('ALL');
    } catch (err: any) {
      setParseError(err.message || 'Network error while parsing statement.');
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Preview Row Mutations
  const toggleApprovePreviewRow = (tempId: string) => {
    if (!preview) return;
    setPreview({
      ...preview,
      transactions: preview.transactions.map(row =>
        row.tempId === tempId ? { ...row, approved: !row.approved } : row
      ),
    });
  };

  const updatePreviewRow = (tempId: string, patch: Partial<ParsedPreviewRow>) => {
    if (!preview) return;
    setPreview({
      ...preview,
      transactions: preview.transactions.map(row => {
        if (row.tempId !== tempId) return row;
        const merged = { ...row, ...patch };
        if (merged.transactionType === 'DEBIT') {
          merged.creditAmount = 0;
        } else {
          merged.debitAmount = 0;
        }
        return merged;
      }),
    });
  };

  const bulkApprovePreview = (mode: 'all_non_dup' | 'debits_only' | 'none') => {
    if (!preview) return;
    setPreview({
      ...preview,
      transactions: preview.transactions.map(row => {
        if (mode === 'none') return { ...row, approved: false };
        if (row.isDuplicateInDb || row.isDuplicateInFile) return { ...row, approved: false };
        if (mode === 'debits_only') return { ...row, approved: row.transactionType === 'DEBIT' };
        return { ...row, approved: true };
      }),
    });
  };

  // Preview Summaries
  const previewStats = useMemo(() => {
    if (!preview) return null;
    let approvedDebits = 0;
    let approvedCredits = 0;
    let approvedDebitAmt = 0;
    let approvedCreditAmt = 0;
    let dupCount = 0;

    for (const r of preview.transactions) {
      if (r.isDuplicateInDb || r.isDuplicateInFile) dupCount++;
      if (!r.approved) continue;
      if (r.transactionType === 'DEBIT') {
        approvedDebits++;
        approvedDebitAmt += Number(r.debitAmount) || 0;
      } else {
        approvedCredits++;
        approvedCreditAmt += Number(r.creditAmount) || 0;
      }
    }

    return {
      total: preview.transactions.length,
      approvedCount: approvedDebits + approvedCredits,
      excludedCount: preview.transactions.length - (approvedDebits + approvedCredits),
      approvedDebits,
      approvedCredits,
      approvedDebitAmt,
      approvedCreditAmt,
      dupCount,
    };
  }, [preview]);

  const filteredPreviewRows = useMemo(() => {
    if (!preview) return [];
    return preview.transactions.filter(r => {
      if (previewFilter === 'DEBIT') return r.transactionType === 'DEBIT';
      if (previewFilter === 'CREDIT') return r.transactionType === 'CREDIT';
      if (previewFilter === 'DUPLICATES') return Boolean(r.isDuplicateInDb || r.isDuplicateInFile);
      return true;
    });
  }, [preview, previewFilter]);

  // Save Approved Statement Import
  const handleSaveApprovedImport = async () => {
    if (!preview) return;
    if (preview.isDuplicateFile) {
      alert('This exact statement file has already been imported. Duplicate statement imports are blocked.');
      return;
    }
    const approvedList = preview.transactions.filter(t => t.approved);
    if (approvedList.length === 0) {
      alert('Please select at least one transaction to approve before saving.');
      return;
    }

    try {
      setIsSavingImport(true);
      setStatusBanner(null);

      const res = await fetch('/api/deposits/bank-statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve_import',
          fileName: preview.fileName,
          fileType: preview.fileType,
          fileHash: preview.fileHash,
          fileSize: preview.fileSize,
          fileUrl: preview.fileUrl || null,
          bankAccount: preview.bankAccount || uploadBankAccount || null,
          statementPeriod: preview.statementPeriod || uploadStatementPeriod || null,
          openingBalance: preview.openingBalance ?? null,
          closingBalance: preview.closingBalance ?? null,
          transactions: preview.transactions,
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setStatusBanner({ type: 'error', text: json.error || 'Failed to save statement transactions.' });
        return;
      }

      setPreview(null);
      setEditingPreviewId(null);
      setSortOrder('asc'); // Automatically display newly imported statement Oldest to Newest
      setStatusBanner({ type: 'success', text: json.message || 'Statement transactions saved permanently in chronological order!' });
      await onRefresh();
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err.message || 'Error saving statement.' });
    } finally {
      setIsSavingImport(false);
    }
  };

  // Filtered & Chronologically Sorted Saved Transactions
  const filteredTransactions = useMemo(() => {
    const matched = transactions.filter(t => {
      if (filterType !== 'ALL' && t.transactionType !== filterType) return false;
      if (filterImportId !== 'All' && t.importId !== filterImportId) return false;
      if (filterExactDate && t.transactionDateStr !== filterExactDate) return false;
      if (!filterExactDate && (filterMonth !== 'All' || filterYear !== 'All')) {
        if (!matchesMonthAndYear(t.transactionDateStr, filterMonth, filterYear)) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const hay = `${t.description} ${t.reference || ''} ${t.bankAccount || ''} ${t.statementPeriod || ''} ${t.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = sortOrder === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      const timeA = parseTxnDateTimestamp(a.transactionDateStr, a.transactionDate);
      const timeB = parseTxnDateTimestamp(b.transactionDateStr, b.transactionDate);
      if (timeA !== timeB) return (timeA - timeB) * dir;
      // Preserve original bank statement sequence for multiple transactions on the same date
      const orderA = a.statementOrder ?? 0;
      const orderB = b.statementOrder ?? 0;
      if (orderA !== orderB) return (orderA - orderB) * dir;
      return a.id.localeCompare(b.id) * dir;
    });
  }, [transactions, filterType, filterImportId, filterExactDate, filterMonth, filterYear, searchQuery, sortOrder]);

  // Pagination slice over sorted & filtered transactions
  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredTransactions.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedTransactions = useMemo(() => {
    if (pageSize === 0) return filteredTransactions;
    const startIdx = (safeCurrentPage - 1) * pageSize;
    return filteredTransactions.slice(startIdx, startIdx + pageSize);
  }, [filteredTransactions, pageSize, safeCurrentPage]);

  const pageStartDisplay = filteredTransactions.length === 0 ? 0 : (pageSize === 0 ? 1 : (safeCurrentPage - 1) * pageSize + 1);
  const pageEndDisplay = pageSize === 0 ? filteredTransactions.length : Math.min(safeCurrentPage * pageSize, filteredTransactions.length);

  // Active import reference (for quick access to original statement & closing balance)
  const activeReferenceImport = useMemo(() => {
    if (filterImportId !== 'All') {
      return imports.find(imp => imp.id === filterImportId) || null;
    }
    return imports[0] || null;
  }, [imports, filterImportId]);

  // Dynamic Totals for Filtered View + Daily / Monthly / Yearly Debit Totals
  const filteredTotals = useMemo(() => {
    let debits = 0;
    let credits = 0;
    let debitRows = 0;
    let creditRows = 0;

    for (const t of filteredTransactions) {
      if (t.transactionType === 'DEBIT') {
        debits += Number(t.debitAmount) || 0;
        debitRows++;
      } else {
        credits += Number(t.creditAmount) || 0;
        creditRows++;
      }
    }

    // Selected-date / selected-month / selected-year debit totals
    const refDate = filterExactDate || getEATISODate();
    const refYear = filterYear !== 'All' ? Number(filterYear) : getEATCurrentYear();
    const refMonth = filterMonth !== 'All' ? filterMonth : getEATCurrentMonthName();

    let dayDebitTotal = 0;
    let monthDebitTotal = 0;
    let yearDebitTotal = 0;

    for (const t of transactions) {
      if (t.transactionType !== 'DEBIT') continue;
      const amt = Number(t.debitAmount) || 0;
      if (t.transactionDateStr === refDate) dayDebitTotal += amt;
      if (matchesMonthAndYear(t.transactionDateStr, refMonth, refYear)) monthDebitTotal += amt;
      if (t.transactionDateStr.startsWith(String(refYear))) yearDebitTotal += amt;
    }

    return {
      debits: Math.round(debits * 100) / 100,
      credits: Math.round(credits * 100) / 100,
      debitRows,
      creditRows,
      refDate,
      refMonth,
      refYear,
      dayDebitTotal: Math.round(dayDebitTotal * 100) / 100,
      monthDebitTotal: Math.round(monthDebitTotal * 100) / 100,
      yearDebitTotal: Math.round(yearDebitTotal * 100) / 100,
    };
  }, [filteredTransactions, transactions, filterExactDate, filterMonth, filterYear]);

  // Edit Saved Transaction Handlers
  const openEditModal = (tx: BankStatementTxnRecord) => {
    setEditingTxn(tx);
    setEditForm({
      transactionDateStr: tx.transactionDateStr,
      valueDateStr: tx.valueDateStr || '',
      description: tx.description,
      reference: tx.reference || '',
      transactionType: tx.transactionType,
      amount: String(tx.transactionType === 'DEBIT' ? tx.debitAmount : tx.creditAmount),
      balanceAfter: tx.balanceAfter !== null && tx.balanceAfter !== undefined ? String(tx.balanceAfter) : '',
      bankAccount: tx.bankAccount || '',
      statementPeriod: tx.statementPeriod || '',
      notes: tx.notes || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTxn) return;
    const numAmt = parseFloat(editForm.amount);
    if (isNaN(numAmt) || numAmt <= 0) {
      alert('Please enter a valid amount greater than zero.');
      return;
    }

    try {
      setIsSubmittingEdit(true);
      const res = await fetch('/api/deposits/bank-statements', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingTxn.id,
          transactionDateStr: editForm.transactionDateStr,
          valueDateStr: editForm.valueDateStr || null,
          description: editForm.description,
          reference: editForm.reference || null,
          transactionType: editForm.transactionType,
          debitAmount: editForm.transactionType === 'DEBIT' ? numAmt : 0,
          creditAmount: editForm.transactionType === 'CREDIT' ? numAmt : 0,
          balanceAfter: editForm.balanceAfter.trim() !== '' ? parseFloat(editForm.balanceAfter) : null,
          bankAccount: editForm.bankAccount || null,
          statementPeriod: editForm.statementPeriod || null,
          notes: editForm.notes || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert(json.error || 'Failed to update transaction.');
        return;
      }
      setEditingTxn(null);
      setStatusBanner({ type: 'success', text: `Transaction ${editingTxn.id} updated with audit log.` });
      await onRefresh();
    } catch (err: any) {
      alert(err.message || 'Error updating transaction.');
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  const handleDeleteTransaction = async (tx: BankStatementTxnRecord) => {
    const confirmed = window.confirm(
      `Delete bank statement record ${tx.id} (${tx.description}, ${fmtCurrency(tx.transactionType === 'DEBIT' ? tx.debitAmount : tx.creditAmount, selectedCurrency)})? This action will be recorded in the Audit Log.`
    );
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/deposits/bank-statements?id=${encodeURIComponent(tx.id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert(json.error || 'Failed to delete record.');
        return;
      }
      setStatusBanner({ type: 'success', text: `Deleted transaction ${tx.id} and logged audit trail.` });
      await onRefresh();
    } catch (err: any) {
      alert(err.message || 'Error deleting record.');
    }
  };

  const handleDeleteImportBatch = async (imp: BankStatementImportRecord) => {
    const confirmed = window.confirm(
      `Delete entire statement import batch ${imp.id} (${imp.fileName}) and all ${imp.approvedCount} associated bank statement transactions? This will NOT delete any member deposits.`
    );
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/deposits/bank-statements?importId=${encodeURIComponent(imp.id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert(json.error || 'Failed to delete import batch.');
        return;
      }
      setStatusBanner({ type: 'success', text: `Import batch ${imp.id} removed with audit trail.` });
      await onRefresh();
    } catch (err: any) {
      alert(err.message || 'Error deleting batch.');
    }
  };

  // Exports (preserve active chronological sortOrder & filters across full matching set)
  const handleExportExcel = () => {
    const params = new URLSearchParams({
      reportType: 'bank-debits',
      txType: filterType,
      month: filterMonth,
      year: String(filterYear),
      date: filterExactDate,
      search: searchQuery,
      sortOrder,
    });
    window.location.href = `/api/deposits/reports?${params.toString()}`;
  };

  const handleExportPDF = async () => {
    const filterLabel = [
      `Type: ${filterType}`,
      filterExactDate ? `Date: ${filterExactDate}` : `${filterMonth} ${filterYear}`,
      searchQuery ? `Search: "${searchQuery}"` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    await exportBankDebitsPDF({
      rows: filteredTransactions,
      filterLabel,
      sortLabel: sortOrder === 'asc' ? 'Oldest to Newest' : 'Newest to Oldest',
      totalDebits: filteredTotals.debits,
      totalCredits: filteredTotals.credits,
      dailyDebits: filteredTotals.dayDebitTotal,
      monthlyDebits: filteredTotals.monthDebitTotal,
      yearlyDebits: filteredTotals.yearDebitTotal,
    });
  };

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      {statusBanner && (
        <div
          className={`p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs font-semibold ${
            statusBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </div>
          <button onClick={() => setStatusBanner(null)} className="p-1 hover:bg-black/5 rounded-lg">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. DAILY / MONTHLY / YEARLY DEBIT TOTALS STRIP */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => setShowPeriodBreakdown(showPeriodBreakdown === 'daily' ? 'none' : 'daily')}
          className="text-left bg-white border border-rose-200/80 hover:border-rose-400 rounded-2xl p-4 shadow-sm transition group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700">Daily Debits</span>
            <Calendar className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-xl font-black text-slate-900 font-mono mt-1">
            {fmtCurrency(filteredTotals.dayDebitTotal, selectedCurrency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
            <span>Date: {filteredTotals.refDate}</span>
            <span className="text-rose-600 font-semibold group-hover:underline">Breakdown ▾</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setShowPeriodBreakdown(showPeriodBreakdown === 'monthly' ? 'none' : 'monthly')}
          className="text-left bg-white border border-rose-200/80 hover:border-rose-400 rounded-2xl p-4 shadow-sm transition group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700">Monthly Debits</span>
            <TrendingDown className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-xl font-black text-slate-900 font-mono mt-1">
            {fmtCurrency(filteredTotals.monthDebitTotal, selectedCurrency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
            <span>Period: {filteredTotals.refMonth} {filteredTotals.refYear}</span>
            <span className="text-rose-600 font-semibold group-hover:underline">Breakdown ▾</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setShowPeriodBreakdown(showPeriodBreakdown === 'yearly' ? 'none' : 'yearly')}
          className="text-left bg-white border border-rose-200/80 hover:border-rose-400 rounded-2xl p-4 shadow-sm transition group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700">Yearly Debits</span>
            <Layers className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-xl font-black text-slate-900 font-mono mt-1">
            {fmtCurrency(filteredTotals.yearDebitTotal, selectedCurrency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
            <span>Year: {filteredTotals.refYear}</span>
            <span className="text-rose-600 font-semibold group-hover:underline">Breakdown ▾</span>
          </div>
        </button>

        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Active View Totals</span>
            <ShieldCheck className="w-4 h-4 text-[#0A5C36]" />
          </div>
          <div className="text-sm font-black text-rose-700 font-mono mt-1 flex items-center gap-1">
            <ArrowDownRight className="w-4 h-4" /> Debits: {fmtCurrency(filteredTotals.debits, selectedCurrency)}
          </div>
          <div className="text-xs font-bold text-emerald-700 font-mono mt-0.5 flex items-center gap-1">
            <ArrowUpRight className="w-3.5 h-3.5" /> Credits: {fmtCurrency(filteredTotals.credits, selectedCurrency)}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            {filteredTotals.debitRows} debit(s) • {filteredTotals.creditRows} credit(s) shown
          </div>
        </div>
      </div>

      {/* Expandable Daily / Monthly / Yearly Debit Breakdown Panel */}
      {showPeriodBreakdown !== 'none' && (
        <div className="bg-white border border-rose-200 rounded-2xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-rose-800">
              {showPeriodBreakdown === 'daily'
                ? 'Daily Bank Debit Totals (Recent Days)'
                : showPeriodBreakdown === 'monthly'
                ? 'Monthly Bank Debit Totals'
                : 'Yearly Bank Debit Totals'}
            </h3>
            <button
              onClick={() => setShowPeriodBreakdown('none')}
              className="text-xs text-slate-500 hover:text-slate-800 font-semibold flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> Close
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
            {showPeriodBreakdown === 'daily' &&
              (breakdowns.daily.filter(b => b.debitCount > 0).length === 0 ? (
                <p className="text-xs text-slate-500 col-span-full">No daily debit totals recorded yet.</p>
              ) : (
                breakdowns.daily
                  .filter(b => b.debitCount > 0)
                  .map(b => (
                    <div key={b.date} className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-100">
                      <div className="text-[11px] font-bold text-slate-700 font-mono">{b.date}</div>
                      <div className="text-xs font-black text-rose-800 font-mono mt-0.5">
                        {fmtCurrency(b.debitTotal, selectedCurrency)}
                      </div>
                      <div className="text-[10px] text-slate-500">{b.debitCount} debit(s)</div>
                    </div>
                  ))
              ))}
            {showPeriodBreakdown === 'monthly' &&
              (breakdowns.monthly.filter(b => b.debitCount > 0).length === 0 ? (
                <p className="text-xs text-slate-500 col-span-full">No monthly debit totals recorded yet.</p>
              ) : (
                breakdowns.monthly
                  .filter(b => b.debitCount > 0)
                  .map(b => (
                    <div key={b.monthKey} className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-100">
                      <div className="text-[11px] font-bold text-slate-700 font-mono">{b.monthKey}</div>
                      <div className="text-xs font-black text-rose-800 font-mono mt-0.5">
                        {fmtCurrency(b.debitTotal, selectedCurrency)}
                      </div>
                      <div className="text-[10px] text-slate-500">{b.debitCount} debit(s)</div>
                    </div>
                  ))
              ))}
            {showPeriodBreakdown === 'yearly' &&
              (breakdowns.yearly.filter(b => b.debitCount > 0).length === 0 ? (
                <p className="text-xs text-slate-500 col-span-full">No yearly debit totals recorded yet.</p>
              ) : (
                breakdowns.yearly
                  .filter(b => b.debitCount > 0)
                  .map(b => (
                    <div key={b.year} className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-100">
                      <div className="text-[11px] font-bold text-slate-700 font-mono">Year {b.year}</div>
                      <div className="text-xs font-black text-rose-800 font-mono mt-0.5">
                        {fmtCurrency(b.debitTotal, selectedCurrency)}
                      </div>
                      <div className="text-[10px] text-slate-500">{b.debitCount} debit(s)</div>
                    </div>
                  ))
              ))}
          </div>
        </div>
      )}

      {/* 2. BANK STATEMENT UPLOAD CARD */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Landmark className="w-4 h-4 text-[#0A5C36]" /> Upload & Extract Bank Statement
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-[#0A5C36]">
                PDF • Excel (.xlsx / .xls) • CSV
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Upload company bank statements to extract debit and credit transactions into a review table before permanent saving.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowImportHistory(!showImportHistory)}
            className="px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1.5 self-start lg:self-auto transition"
          >
            <History className="w-4 h-4 text-[#0A5C36]" />
            Import History ({imports.length})
          </button>
        </div>

        {/* Strict Accounting Separation Notice */}
        <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong className="font-bold">Strict Accounting Rule:</strong> Uploading a bank statement saves approved records{' '}
            <strong>only</strong> inside <em>Bank Statement &amp; Debit Records</em>. It will{' '}
            <strong>NOT</strong> automatically create operating expenses, loans, member withdrawals, or duplicate member deposits.
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
              Bank Account (Optional — Auto-Detected)
            </label>
            <input
              type="text"
              value={uploadBankAccount}
              onChange={e => setUploadBankAccount(e.target.value)}
              placeholder="e.g. Equity Bank Kenya • A/C 1760287177880"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
              Statement Period (Optional — Auto-Detected)
            </label>
            <input
              type="text"
              value={uploadStatementPeriod}
              onChange={e => setUploadStatementPeriod(e.target.value)}
              placeholder="e.g. 01 Oct 2026 - 31 Oct 2026"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.xlsx,.xls,.csv,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              onChange={handleFileChange}
              className="hidden"
              id="bank-statement-file-input"
            />
            <label
              htmlFor="bank-statement-file-input"
              className={`w-full py-2.5 px-4 rounded-xl bg-[#0A5C36] hover:bg-[#064E3B] text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-md cursor-pointer transition ${
                isParsing ? 'opacity-60 pointer-events-none' : ''
              }`}
            >
              {isParsing ? (
                <>
                  <RotateCw className="w-4 h-4 animate-spin" />
                  <span>Extracting Statement Data...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>Upload Bank Statement (PDF / Excel / CSV)</span>
                </>
              )}
            </label>
          </div>
        </div>

        {parseError && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{parseError}</span>
          </div>
        )}
      </div>

      {/* 3. PRE-SAVE STATEMENT EXTRACTION REVIEW TABLE */}
      {preview && previewStats && (
        <div className="bg-white border-2 border-[#0A5C36] rounded-2xl p-5 shadow-lg space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-black uppercase">
                  Review Before Saving
                </span>
                <h3 className="text-base font-extrabold text-slate-900">{preview.fileName}</h3>
                <span className="text-xs font-mono text-slate-500">({preview.fileType})</span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Account: <strong>{preview.bankAccount || 'Not detected'}</strong> • Period:{' '}
                <strong>{preview.statementPeriod || 'Not detected'}</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setEditingPreviewId(null);
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-bold self-start lg:self-auto flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> Discard Preview
            </button>
          </div>

          {preview.isDuplicateFile && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-black uppercase">Duplicate Statement File Detected</div>
                <p className="mt-0.5">
                  This exact file was already imported on{' '}
                  <strong>{new Date(preview.existingImport?.createdAt).toLocaleString()}</strong> by{' '}
                  <strong>{preview.existingImport?.importedBy}</strong> (Batch {preview.existingImport?.id}). Re-importing the same file is blocked to protect data integrity.
                </p>
              </div>
            </div>
          )}

          {preview.warnings && preview.warnings.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
              {preview.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Review Summary Pills & Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setPreviewFilter('ALL')}
                className={`px-3 py-1 rounded-lg font-bold transition ${
                  previewFilter === 'ALL' ? 'bg-[#0A5C36] text-white' : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                All Extracted ({previewStats.total})
              </button>
              <button
                type="button"
                onClick={() => setPreviewFilter('DEBIT')}
                className={`px-3 py-1 rounded-lg font-bold transition ${
                  previewFilter === 'DEBIT' ? 'bg-rose-600 text-white' : 'bg-white border border-rose-200 text-rose-700'
                }`}
              >
                Debits ({preview.transactions.filter(t => t.transactionType === 'DEBIT').length})
              </button>
              <button
                type="button"
                onClick={() => setPreviewFilter('CREDIT')}
                className={`px-3 py-1 rounded-lg font-bold transition ${
                  previewFilter === 'CREDIT' ? 'bg-emerald-600 text-white' : 'bg-white border border-emerald-200 text-emerald-700'
                }`}
              >
                Credits ({preview.transactions.filter(t => t.transactionType === 'CREDIT').length})
              </button>
              {previewStats.dupCount > 0 && (
                <button
                  type="button"
                  onClick={() => setPreviewFilter('DUPLICATES')}
                  className={`px-3 py-1 rounded-lg font-bold transition ${
                    previewFilter === 'DUPLICATES' ? 'bg-amber-600 text-white' : 'bg-white border border-amber-300 text-amber-800'
                  }`}
                >
                  Duplicates Flagged ({previewStats.dupCount})
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => bulkApprovePreview('all_non_dup')}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-bold text-slate-700"
              >
                Approve All Non-Duplicates
              </button>
              <button
                type="button"
                onClick={() => bulkApprovePreview('debits_only')}
                className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 hover:bg-rose-50 font-bold text-rose-700"
              >
                Approve Debits Only
              </button>
              <button
                type="button"
                onClick={() => bulkApprovePreview('none')}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-bold text-slate-500"
              >
                Unselect All
              </button>
            </div>
          </div>

          {/* Review Table */}
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs text-slate-800">
              <thead className="bg-slate-100 text-slate-700 uppercase text-[10px] font-bold">
                <tr>
                  <th className="p-3 w-10 text-center">Approve</th>
                  <th className="p-3">Date</th>
                  <th className="p-3">Type</th>
                  <th className="p-3">Description / Details</th>
                  <th className="p-3">Reference</th>
                  <th className="p-3 text-right">Debit (KES)</th>
                  <th className="p-3 text-right">Credit (KES)</th>
                  <th className="p-3 text-right">Balance After</th>
                  <th className="p-3 text-center">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPreviewRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-6 text-center text-slate-500">
                      No transactions in this filter category.
                    </td>
                  </tr>
                ) : (
                  filteredPreviewRows.map(row => {
                    const isEditing = editingPreviewId === row.tempId;
                    const isDup = Boolean(row.isDuplicateInDb || row.isDuplicateInFile);

                    return (
                      <tr
                        key={row.tempId}
                        className={`${
                          isDup
                            ? 'bg-amber-50/70'
                            : !row.approved
                            ? 'opacity-50 bg-slate-50'
                            : row.transactionType === 'DEBIT'
                            ? 'bg-white'
                            : 'bg-emerald-50/30'
                        }`}
                      >
                        <td className="p-3 text-center">
                          <input
                            type="checkbox"
                            checked={row.approved}
                            onChange={() => toggleApprovePreviewRow(row.tempId)}
                            className="w-4 h-4 accent-[#0A5C36] cursor-pointer"
                            title={isDup ? row.duplicateReason || 'Duplicate flagged' : 'Toggle approval'}
                          />
                        </td>
                        <td className="p-3 font-mono whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="date"
                              value={row.transactionDateStr}
                              onChange={e => updatePreviewRow(row.tempId, { transactionDateStr: e.target.value })}
                              className="border border-emerald-400 rounded px-1.5 py-1 text-xs bg-white"
                            />
                          ) : (
                            <div>
                              <div>{row.transactionDateStr}</div>
                              {row.valueDateStr && row.valueDateStr !== row.transactionDateStr && (
                                <div className="text-[10px] text-amber-700 font-semibold">
                                  Val: {row.valueDateStr}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-3 whitespace-nowrap">
                          {isEditing ? (
                            <select
                              value={row.transactionType}
                              onChange={e => {
                                const nextType = e.target.value as 'DEBIT' | 'CREDIT';
                                const amt = row.transactionType === 'DEBIT' ? row.debitAmount : row.creditAmount;
                                updatePreviewRow(row.tempId, {
                                  transactionType: nextType,
                                  debitAmount: nextType === 'DEBIT' ? amt : 0,
                                  creditAmount: nextType === 'CREDIT' ? amt : 0,
                                });
                              }}
                              className="border border-emerald-400 rounded px-1.5 py-1 text-xs bg-white font-bold"
                            >
                              <option value="DEBIT">DEBIT</option>
                              <option value="CREDIT">CREDIT</option>
                            </select>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                row.transactionType === 'DEBIT'
                                  ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                  : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              }`}
                            >
                              {row.transactionType}
                            </span>
                          )}
                        </td>
                        <td className="p-3 min-w-[200px]">
                          {isEditing ? (
                            <input
                              type="text"
                              value={row.description}
                              onChange={e => updatePreviewRow(row.tempId, { description: e.target.value })}
                              className="w-full border border-emerald-400 rounded px-2 py-1 text-xs bg-white"
                            />
                          ) : (
                            <div>
                              <div className="font-semibold text-slate-900">{row.description}</div>
                              {isDup && (
                                <span className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-950 text-[10px] font-bold">
                                  <AlertTriangle className="w-3 h-3" /> {row.duplicateReason || 'Duplicate detected'}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-3 font-mono whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="text"
                              value={row.reference || ''}
                              onChange={e => updatePreviewRow(row.tempId, { reference: e.target.value || null })}
                              placeholder="Optional ref"
                              className="w-28 border border-emerald-400 rounded px-1.5 py-1 text-xs bg-white"
                            />
                          ) : (
                            row.reference || <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-rose-700 whitespace-nowrap">
                          {isEditing && row.transactionType === 'DEBIT' ? (
                            <input
                              type="number"
                              step="0.01"
                              value={row.debitAmount}
                              onChange={e => updatePreviewRow(row.tempId, { debitAmount: parseFloat(e.target.value) || 0 })}
                              className="w-24 border border-emerald-400 rounded px-1.5 py-1 text-xs text-right bg-white"
                            />
                          ) : row.debitAmount > 0 ? (
                            row.debitAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                          {isEditing && row.transactionType === 'CREDIT' ? (
                            <input
                              type="number"
                              step="0.01"
                              value={row.creditAmount}
                              onChange={e => updatePreviewRow(row.tempId, { creditAmount: parseFloat(e.target.value) || 0 })}
                              className="w-24 border border-emerald-400 rounded px-1.5 py-1 text-xs text-right bg-white"
                            />
                          ) : row.creditAmount > 0 ? (
                            row.creditAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="p-3 text-right font-mono text-slate-600 whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="number"
                              step="0.01"
                              value={row.balanceAfter ?? ''}
                              onChange={e =>
                                updatePreviewRow(row.tempId, {
                                  balanceAfter: e.target.value === '' ? null : parseFloat(e.target.value),
                                })
                              }
                              className="w-24 border border-emerald-400 rounded px-1.5 py-1 text-xs text-right bg-white"
                            />
                          ) : row.balanceAfter !== null && row.balanceAfter !== undefined ? (
                            row.balanceAfter.toLocaleString('en-US', { minimumFractionDigits: 2 })
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <button
                            type="button"
                            onClick={() => setEditingPreviewId(isEditing ? null : row.tempId)}
                            className={`p-1.5 rounded-lg border transition ${
                              isEditing
                                ? 'bg-[#0A5C36] text-white border-[#0A5C36]'
                                : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                            title={isEditing ? 'Done editing row' : 'Edit extracted row before saving'}
                          >
                            {isEditing ? <Check className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Review Footer & Approve Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
            <div className="text-xs text-slate-700 space-y-0.5">
              <div>
                Selected to Save: <strong>{previewStats.approvedCount}</strong> transaction(s) (
                <span className="text-rose-700 font-bold">
                  {previewStats.approvedDebits} Debits = {fmtCurrency(previewStats.approvedDebitAmt, selectedCurrency)}
                </span>
                {' • '}
                <span className="text-emerald-700 font-bold">
                  {previewStats.approvedCredits} Credits = {fmtCurrency(previewStats.approvedCreditAmt, selectedCurrency)}
                </span>
                )
              </div>
              <div className="text-[11px] text-slate-500">
                Excluded / Duplicate rows skipped: {previewStats.excludedCount}
              </div>
            </div>

            <button
              type="button"
              disabled={isSavingImport || preview.isDuplicateFile || previewStats.approvedCount === 0}
              onClick={handleSaveApprovedImport}
              className="px-6 py-2.5 rounded-xl bg-[#0A5C36] hover:bg-[#064E3B] disabled:opacity-50 text-white font-extrabold text-xs shadow-md flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed"
            >
              {isSavingImport ? (
                <>
                  <RotateCw className="w-4 h-4 animate-spin" />
                  <span>Saving Permanently...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Approve &amp; Save {previewStats.approvedCount} Transactions</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* 4. IMPORT HISTORY DRAWER */}
      {showImportHistory && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-[#0A5C36]" /> Uploaded Bank Statement History
            </h3>
            <button onClick={() => setShowImportHistory(false)} className="text-xs text-slate-500 hover:text-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>

          {imports.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">No bank statements have been imported yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-800">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="p-2.5">Batch ID</th>
                    <th className="p-2.5">File Name &amp; Status</th>
                    <th className="p-2.5">Account / Period</th>
                    <th className="p-2.5 text-right">Debits</th>
                    <th className="p-2.5 text-right">Credits</th>
                    <th className="p-2.5 text-right">Balances</th>
                    <th className="p-2.5">Imported By</th>
                    <th className="p-2.5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {imports.map(imp => (
                    <tr key={imp.id} className="hover:bg-slate-50/70">
                      <td className="p-2.5 font-mono font-bold text-slate-700">{imp.id}</td>
                      <td className="p-2.5 font-semibold text-slate-900">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{imp.fileName}</span>
                          {imp.status && (
                            <span className="px-1.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#0A5C36] text-[9px] font-bold">
                              {imp.status}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-500 uppercase">
                          {imp.fileType} • {imp.approvedCount} saved / {imp.excludedCount} excluded
                        </span>
                      </td>
                      <td className="p-2.5 text-slate-600">
                        <div>{imp.bankAccount || '-'}</div>
                        <div className="text-[10px] text-slate-400">{imp.statementPeriod || '-'}</div>
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold text-rose-700">
                        {fmtCurrency(imp.totalDebitAmount, selectedCurrency)}
                        <div className="text-[10px] text-slate-500 font-sans">{imp.debitCount} txn(s)</div>
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold text-emerald-700">
                        {fmtCurrency(imp.totalCreditAmount, selectedCurrency)}
                        <div className="text-[10px] text-slate-500 font-sans">{imp.creditCount} txn(s)</div>
                      </td>
                      <td className="p-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                        <div className="text-[10px] text-slate-500">
                          Open: {imp.openingBalance !== null && imp.openingBalance !== undefined ? fmtCurrency(imp.openingBalance, selectedCurrency) : '-'}
                        </div>
                        <div className="font-bold text-[#064E3B]">
                          Close: {imp.closingBalance !== null && imp.closingBalance !== undefined ? fmtCurrency(imp.closingBalance, selectedCurrency) : '-'}
                        </div>
                      </td>
                      <td className="p-2.5 text-slate-600">
                        <div>{imp.importedBy}</div>
                        <div className="text-[10px] text-slate-400">
                          {new Date(imp.createdAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })}
                        </div>
                      </td>
                      <td className="p-2.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setFilterImportId(imp.id);
                              setFilterType('ALL');
                            }}
                            className="px-2 py-1 rounded-lg bg-emerald-50 text-[#0A5C36] border border-emerald-200 text-[10px] font-bold hover:bg-emerald-100"
                          >
                            Filter
                          </button>
                          {imp.fileUrl && (
                            <a
                              href={imp.fileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-1 rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-200 text-[10px] font-bold inline-flex items-center gap-1"
                              title="Open Original Reference Statement PDF"
                            >
                              <ExternalLink className="w-3 h-3" /> Original PDF
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteImportBatch(imp)}
                            className="p-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
                            title="Delete Statement Batch"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 5. SAVED BANK STATEMENT & DEBIT RECORDS TOOLBAR */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-rose-600" /> Saved Bank Statement &amp; Debit Records
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Permanent chronological ledger of bank account debits and credits reconciled against verified statements.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeReferenceImport?.fileUrl && (
              <a
                href={activeReferenceImport.fileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-[#0A5C36] rounded-xl text-xs font-bold flex items-center gap-1.5 border border-emerald-200 transition"
                title="View Original Bank Statement PDF Reference"
              >
                <ExternalLink className="w-3.5 h-3.5" /> View Original Statement PDF
              </a>
            )}
            <button
              type="button"
              onClick={onRefresh}
              className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-slate-200 transition"
            >
              <RotateCw className={`w-3.5 h-3.5 text-emerald-600 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-slate-200 transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> Export Excel
            </button>
            <button
              type="button"
              onClick={handleExportPDF}
              className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-slate-200 transition"
            >
              <FileText className="w-3.5 h-3.5 text-rose-600" /> Export PDF
            </button>
          </div>
        </div>

        {/* Verified Statement Balance Reference Strip */}
        {activeReferenceImport && (activeReferenceImport.openingBalance !== null && activeReferenceImport.openingBalance !== undefined || activeReferenceImport.closingBalance !== null && activeReferenceImport.closingBalance !== undefined) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80 text-[11px] text-emerald-950">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-extrabold text-[#0A5C36] flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" /> {activeReferenceImport.id} ({activeReferenceImport.statementPeriod || activeReferenceImport.fileName})
              </span>
              {activeReferenceImport.openingBalance !== null && activeReferenceImport.openingBalance !== undefined && (
                <span>
                  Opening Balance: <strong className="font-mono">{fmtCurrency(activeReferenceImport.openingBalance, selectedCurrency)}</strong>
                </span>
              )}
              {activeReferenceImport.closingBalance !== null && activeReferenceImport.closingBalance !== undefined && (
                <span>
                  Closing Balance: <strong className="font-mono text-[#064E3B]">{fmtCurrency(activeReferenceImport.closingBalance, selectedCurrency)}</strong>
                </span>
              )}
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white border border-emerald-200 text-[#0A5C36]">
              {activeReferenceImport.status}
            </span>
          </div>
        )}

        {/* Filters & Chronological Date Sort Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 pt-3 border-t border-slate-100">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search description, reference, account..."
              className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <select
              aria-label="Filter by transaction type"
              value={filterType}
              onChange={e => setFilterType(e.target.value as 'DEBIT' | 'CREDIT' | 'ALL')}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none focus:border-emerald-500"
            >
              <option value="ALL">All Statement Records</option>
              <option value="DEBIT">Debits Only (Money Out)</option>
              <option value="CREDIT">Credits Only (Money In)</option>
            </select>
          </div>

          <div>
            <select
              aria-label="Sort transactions by date"
              data-testid="bank-statement-sort-select"
              value={sortOrder}
              onChange={e => setSortOrder(e.target.value as 'asc' | 'desc')}
              className="w-full bg-emerald-50 border border-emerald-300 text-[#064E3B] rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none focus:border-[#0A5C36]"
              title="Sort transactions chronologically by actual transaction date"
            >
              <option value="asc">Date: Oldest to Newest</option>
              <option value="desc">Date: Newest to Oldest</option>
            </select>
          </div>

          <div>
            <input
              type="date"
              value={filterExactDate}
              onChange={e => setFilterExactDate(e.target.value)}
              title="Filter by exact transaction date"
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <select
              value={filterMonth}
              onChange={e => {
                setFilterExactDate('');
                setFilterMonth(e.target.value);
              }}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs focus:outline-none focus:border-emerald-500"
            >
              <option value="All">All Months</option>
              {ALL_MONTHS.map(m => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={filterYear}
              onChange={e => {
                setFilterExactDate('');
                setFilterYear(e.target.value === 'All' ? 'All' : parseInt(e.target.value, 10));
              }}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none focus:border-emerald-500"
            >
              <option value="All">All Years</option>
              {AVAILABLE_YEARS.map(y => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        {(filterImportId !== 'All' || filterExactDate || filterMonth !== 'All' || filterYear !== 'All' || searchQuery || filterType !== 'ALL') && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">Active filters applied.</span>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setFilterExactDate('');
                setFilterMonth('All');
                setFilterYear('All');
                setFilterImportId('All');
                setFilterType('ALL');
              }}
              className="text-[#0A5C36] font-bold hover:underline"
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>

      {/* 6. SAVED BANK STATEMENT TRANSACTIONS TABLE (Desktop + Responsive Mobile Scroll) */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-800">
            <thead className="bg-rose-50 border-b border-rose-200/80 text-rose-900 uppercase text-[10px] font-bold tracking-wider">
              <tr>
                <th className="p-3.5">
                  <button
                    type="button"
                    onClick={() => setSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'))}
                    className="inline-flex items-center gap-1 uppercase font-bold text-rose-900 hover:text-[#0A5C36] transition cursor-pointer"
                    title={`Currently sorted ${sortOrder === 'asc' ? 'Oldest to Newest' : 'Newest to Oldest'} — click to reverse`}
                  >
                    <span>Date</span>
                    {sortOrder === 'asc' ? (
                      <ArrowUp className="w-3.5 h-3.5 text-[#0A5C36]" />
                    ) : (
                      <ArrowDown className="w-3.5 h-3.5 text-[#0A5C36]" />
                    )}
                  </button>
                </th>
                <th className="p-3.5">Type</th>
                <th className="p-3.5">Description / Details</th>
                <th className="p-3.5">Reference</th>
                <th className="p-3.5 text-right">Debit Amount</th>
                <th className="p-3.5 text-right">Credit Amount</th>
                <th className="p-3.5 text-right">Balance After</th>
                <th className="p-3.5">Account / Period</th>
                <th className="p-3.5 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedTransactions.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-10 text-center text-slate-500">
                    <div className="font-semibold text-slate-700 mb-1">No bank statement transactions found.</div>
                    <div className="text-xs">
                      Upload a PDF, Excel (.xlsx/.xls), or CSV company bank statement above to extract and approve transactions.
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedTransactions.map((tx, idx) => (
                  <tr
                    key={tx.id}
                    className={`${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'} hover:bg-rose-50/30 transition-colors`}
                  >
                    <td className="p-3.5 font-mono font-semibold whitespace-nowrap">
                      <div>{tx.transactionDateStr}</div>
                      {tx.valueDateStr && tx.valueDateStr !== tx.transactionDateStr && (
                        <div className="text-[10px] text-amber-700 font-semibold">
                          Value: {tx.valueDateStr}
                        </div>
                      )}
                      <span className="text-[10px] text-slate-400 font-normal">
                        {tx.statementOrder ? `#${tx.statementOrder} • ` : ''}{tx.id}
                      </span>
                    </td>
                    <td className="p-3.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                          tx.transactionType === 'DEBIT'
                            ? 'bg-rose-50 text-rose-800 border-rose-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {tx.transactionType}
                      </span>
                    </td>
                    <td className="p-3.5 max-w-xs">
                      <div className="font-semibold text-slate-900">{tx.description}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Source: Bank Statement ({tx.statementImport?.fileName || tx.importId})
                      </div>
                    </td>
                    <td className="p-3.5 font-mono text-slate-700 whitespace-nowrap">
                      {tx.reference || <span className="text-slate-400">-</span>}
                    </td>
                    <td className="p-3.5 text-right font-mono font-black text-rose-700 whitespace-nowrap">
                      {tx.debitAmount > 0 ? fmtCurrency(tx.debitAmount, selectedCurrency) : <span className="text-slate-300">-</span>}
                    </td>
                    <td className="p-3.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                      {tx.creditAmount > 0 ? fmtCurrency(tx.creditAmount, selectedCurrency) : <span className="text-slate-300">-</span>}
                    </td>
                    <td className="p-3.5 text-right font-mono text-slate-600 whitespace-nowrap">
                      {tx.balanceAfter !== null && tx.balanceAfter !== undefined
                        ? fmtCurrency(tx.balanceAfter, selectedCurrency)
                        : <span className="text-slate-400">-</span>}
                    </td>
                    <td className="p-3.5 text-slate-600 whitespace-nowrap">
                      <div className="text-[11px] font-semibold">{tx.bankAccount || '-'}</div>
                      <div className="text-[10px] text-slate-400">{tx.statementPeriod || '-'}</div>
                    </td>
                    <td className="p-3.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(tx)}
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-[#0A5C36] transition"
                          title="Edit bank statement record"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTransaction(tx)}
                          className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 transition"
                          title="Delete bank statement record"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredTransactions.length > 0 && (
              <tfoot className="bg-[#E6F4EA] border-t-2 border-emerald-200 font-mono text-xs font-black text-[#064E3B]">
                <tr>
                  <td colSpan={4} className="p-3.5 font-sans">
                    TOTAL ({filteredTransactions.length} matching transaction(s))
                  </td>
                  <td className="p-3.5 text-right text-rose-800 whitespace-nowrap">
                    {fmtCurrency(filteredTotals.debits, selectedCurrency)}
                  </td>
                  <td className="p-3.5 text-right text-emerald-800 whitespace-nowrap">
                    {fmtCurrency(filteredTotals.credits, selectedCurrency)}
                  </td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Pagination & Chronological Sort Status Footer */}
        {filteredTransactions.length > 0 && (
          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Showing <strong className="text-slate-900">{pageStartDisplay}–{pageEndDisplay}</strong> of{' '}
                <strong className="text-slate-900">{filteredTransactions.length}</strong> transaction(s)
              </span>
              <span className="text-slate-300">•</span>
              <span className="font-semibold text-[#0A5C36]">
                Order: {sortOrder === 'asc' ? 'Oldest to Newest' : 'Newest to Oldest'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                <span>Rows:</span>
                <select
                  aria-label="Rows per page"
                  value={pageSize}
                  onChange={e => setPageSize(Number(e.target.value))}
                  className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 focus:outline-none focus:border-[#0A5C36]"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={0}>All</option>
                </select>
              </label>

              {pageSize !== 0 && totalPages > 1 && (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safeCurrentPage <= 1}
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-40 font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Prev
                  </button>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[#064E3B] font-bold">
                    Page {safeCurrentPage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeCurrentPage >= totalPages}
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-40 font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                  >
                    Next <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 7. EDIT SAVED TRANSACTION MODAL */}
      {editingTxn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-100">
              <div>
                <h3 className="font-extrabold text-slate-900 text-base">Edit Bank Statement Transaction</h3>
                <p className="text-xs text-slate-500 font-mono">{editingTxn.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTxn(null)}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Transaction Date *</label>
                  <input
                    type="date"
                    required
                    value={editForm.transactionDateStr}
                    onChange={e => setEditForm({ ...editForm, transactionDateStr: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Value Date (Optional)</label>
                  <input
                    type="date"
                    value={editForm.valueDateStr}
                    onChange={e => setEditForm({ ...editForm, valueDateStr: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Type *</label>
                  <select
                    value={editForm.transactionType}
                    onChange={e => setEditForm({ ...editForm, transactionType: e.target.value as 'DEBIT' | 'CREDIT' })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-bold"
                  >
                    <option value="DEBIT">DEBIT (Money Out)</option>
                    <option value="CREDIT">CREDIT (Money In)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Description / Details *</label>
                <input
                  type="text"
                  required
                  value={editForm.description}
                  onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Amount ({selectedCurrency}) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={editForm.amount}
                    onChange={e => setEditForm({ ...editForm, amount: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Reference</label>
                  <input
                    type="text"
                    value={editForm.reference}
                    onChange={e => setEditForm({ ...editForm, reference: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Balance After</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editForm.balanceAfter}
                    onChange={e => setEditForm({ ...editForm, balanceAfter: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Bank Account</label>
                  <input
                    type="text"
                    value={editForm.bankAccount}
                    onChange={e => setEditForm({ ...editForm, bankAccount: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Statement Period</label>
                  <input
                    type="text"
                    value={editForm.statementPeriod}
                    onChange={e => setEditForm({ ...editForm, statementPeriod: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingTxn(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-bold hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingEdit}
                  className="px-5 py-2 rounded-xl bg-[#0A5C36] hover:bg-[#064E3B] text-white font-bold shadow-md disabled:opacity-50"
                >
                  {isSubmittingEdit ? 'Saving...' : 'Save Changes (Audited)'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
