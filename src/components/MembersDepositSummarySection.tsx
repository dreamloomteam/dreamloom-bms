'use client';

import React, { useState, useMemo } from 'react';
import {
  Users, FileSpreadsheet, FileText, Plus, Eye, Edit3, RotateCcw,
  CheckCircle2, AlertTriangle, Link2, Unlink, Calendar, Search,
  X, ShieldCheck, ArrowRightLeft, UserCheck, Info, Clock
} from 'lucide-react';
import {
  ALL_MONTHS,
  AVAILABLE_YEARS,
  matchesMonthAndYear,
} from '@/lib/dateUtils';
import type { DepositRecord } from '@/components/DepositsTab';
import type { BankStatementTxnRecord } from '@/components/BankStatementDebitsSection';
import {
  exportMembersDepositSummaryPDF,
  exportSingleMemberDepositsPDF,
} from '@/lib/depositPdfExporter';

export interface ReconciliationSuggestion {
  bankTransactionId: string;
  depositId: number;
  depositCustomId: string;
  depositorName: string;
  depositDate: string;
  depositAmount: number;
  depositReference: string | null;
  confidence: 'High' | 'Medium';
  matchReason: string;
}

interface Props {
  members: any[];
  deposits: DepositRecord[];
  bankTransactions: BankStatementTxnRecord[];
  reconciliationSuggestions: ReconciliationSuggestion[];
  canEdit: boolean;
  selectedCurrency?: string;
  onAddDepositForMember: (member?: any) => void;
  onEditDeposit: (deposit: DepositRecord) => void;
  onReverseDeposit: (deposit: DepositRecord) => void;
  onReconcileDeposit: (deposit: DepositRecord) => void;
  onRefreshAll: () => Promise<void>;
}

const fmtCurrency = (val: number, cur = 'KES') =>
  `${cur} ${Number(val || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MembersDepositSummarySection({
  members,
  deposits,
  bankTransactions,
  reconciliationSuggestions,
  canEdit,
  selectedCurrency = 'KES',
  onAddDepositForMember,
  onEditDeposit,
  onReverseDeposit,
  onReconcileDeposit,
  onRefreshAll,
}: Props) {
  // Filters
  const [selectedMemberId, setSelectedMemberId] = useState<string>('All');
  const [filterMonth, setFilterMonth] = useState<string>('All');
  const [filterYear, setFilterYear] = useState<number | string>('All');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Member History Modal
  const [historyMemberId, setHistoryMemberId] = useState<number | null>(null);

  // Reconciliation Workbench state
  const [reconTab, setReconTab] = useState<'suggestions' | 'unmatched_credits' | 'matched' | 'unmatched_deposits'>('suggestions');
  const [manualMatchCredit, setManualMatchCredit] = useState<BankStatementTxnRecord | null>(null);
  const [manualMatchDepositId, setManualMatchDepositId] = useState<string>('');
  const [manualMatchNotes, setManualMatchNotes] = useState<string>('');
  const [isProcessingRecon, setIsProcessingRecon] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Reporting period display label
  const periodLabel = useMemo(() => {
    if (customStartDate || customEndDate) {
      return `${customStartDate || 'Start'} to ${customEndDate || 'Present'}`;
    }
    if (filterMonth !== 'All' || filterYear !== 'All') {
      return `${filterMonth === 'All' ? 'All Months' : filterMonth} ${filterYear === 'All' ? '' : filterYear}`.trim();
    }
    return 'All Time';
  }, [customStartDate, customEndDate, filterMonth, filterYear]);

  // Active (non-reversed) deposits filtered by selected period
  const periodActiveDeposits = useMemo(() => {
    return deposits.filter(dep => {
      if (dep.isReversed) return false;
      const dStr = typeof dep.date === 'string' ? dep.date.slice(0, 10) : new Date(dep.date).toISOString().slice(0, 10);
      if (customStartDate && dStr < customStartDate) return false;
      if (customEndDate && dStr > customEndDate) return false;
      if (!customStartDate && !customEndDate && (filterMonth !== 'All' || filterYear !== 'All')) {
        if (!matchesMonthAndYear(dStr, filterMonth, filterYear)) return false;
      }
      return true;
    });
  }, [deposits, customStartDate, customEndDate, filterMonth, filterYear]);

  // Helper: resolve numeric database ID from either { dbId: 1, id: 'MEM-001' } or { id: 1 }
  const resolveMemberDbId = (m: any): number => {
    if (m?.dbId !== undefined && m?.dbId !== null && !isNaN(Number(m.dbId))) {
      return Number(m.dbId);
    }
    if (typeof m?.id === 'number') return m.id;
    const digits = String(m?.id || '').replace(/\D/g, '');
    return digits ? Number(digits) : 0;
  };

  const resolveMemberCode = (m: any, dbId: number): string => {
    if (typeof m?.id === 'string' && m.id.toUpperCase().startsWith('MEM-')) return m.id;
    return `MEM-${String(dbId).padStart(3, '0')}`;
  };

  // Helper: map a deposit to a registered member (strictly by memberId or exact case-insensitive fullName)
  const memberLookupByName = useMemo(() => {
    const map = new Map<string, number>();
    members.forEach(m => {
      const dbId = resolveMemberDbId(m);
      if (m.fullName && dbId > 0) map.set(m.fullName.trim().toLowerCase(), dbId);
    });
    return map;
  }, [members]);

  // Per-member summary rows
  const memberSummaryData = useMemo(() => {
    const byMemberId = new Map<number, DepositRecord[]>();
    const externalDeposits: DepositRecord[] = [];

    for (const dep of periodActiveDeposits) {
      let resolvedId: number | null = dep.memberId ? Number(dep.memberId) : null;
      if (!resolvedId && dep.depositorName) {
        const matched = memberLookupByName.get(dep.depositorName.trim().toLowerCase());
        if (matched) resolvedId = matched;
      }
      if (resolvedId) {
        const list = byMemberId.get(resolvedId) || [];
        list.push(dep);
        byMemberId.set(resolvedId, list);
      } else {
        externalDeposits.push(dep);
      }
    }

    const rows = members
      .map(m => {
        const dbId = resolveMemberDbId(m);
        const code = resolveMemberCode(m, dbId);
        return { m, dbId, code };
      })
      .filter(({ m, dbId, code }) => {
        if (selectedMemberId !== 'All' && String(dbId) !== String(selectedMemberId)) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          if (
            !(m.fullName || '').toLowerCase().includes(q) &&
            !(m.nationalId || '').toLowerCase().includes(q) &&
            !code.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .map(({ m, dbId, code }) => {
        const mDeps = (byMemberId.get(dbId) || []).sort(
          (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
        );
        const totalDeposited = mDeps.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
        const reconciledCount = mDeps.filter(d => d.reconciliationStatus === 'Reconciled').length;
        const latestDate =
          mDeps.length > 0
            ? new Date(mDeps[0].date).toISOString().slice(0, 10)
            : 'No deposits';

        return {
          member: m,
          memberId: dbId,
          memberCode: code,
          fullName: m.fullName,
          nationalId: m.nationalId || '-',
          email: m.email || '',
          deposits: mDeps,
          transactionCount: mDeps.length,
          totalDeposited: Math.round(totalDeposited * 100) / 100,
          reconciledCount,
          latestDate,
        };
      });

    const grandTotalMembers = rows.reduce((acc, r) => acc + r.totalDeposited, 0);
    const grandTotalTransactions = rows.reduce((acc, r) => acc + r.transactionCount, 0);
    const activeContributingMembers = rows.filter(r => r.transactionCount > 0).length;
    const externalTotal = externalDeposits.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);

    return {
      rows,
      grandTotalMembers: Math.round(grandTotalMembers * 100) / 100,
      grandTotalTransactions,
      activeContributingMembers,
      externalDeposits,
      externalTotal: Math.round(externalTotal * 100) / 100,
    };
  }, [members, periodActiveDeposits, memberLookupByName, selectedMemberId, searchQuery]);

  // Bank Statement Credit Reconciliation datasets
  const bankCredits = useMemo(
    () => bankTransactions.filter(t => t.status === 'Approved' && t.transactionType === 'CREDIT'),
    [bankTransactions]
  );

  const matchedCredits = useMemo(
    () => bankCredits.filter(c => c.reconciliationStatus === 'Reconciled' && c.matchedDepositId),
    [bankCredits]
  );

  const unmatchedCredits = useMemo(
    () => bankCredits.filter(c => !(c.reconciliationStatus === 'Reconciled' && c.matchedDepositId)),
    [bankCredits]
  );

  const matchedDepositIdsSet = useMemo(
    () => new Set(matchedCredits.map(c => c.matchedDepositId as number)),
    [matchedCredits]
  );

  const unmatchedActiveDeposits = useMemo(
    () => deposits.filter(d => !d.isReversed && !matchedDepositIdsSet.has(d.id) && d.reconciliationStatus !== 'Reconciled'),
    [deposits, matchedDepositIdsSet]
  );

  const selectedHistoryRow = useMemo(() => {
    if (historyMemberId === null) return null;
    return memberSummaryData.rows.find(r => r.memberId === historyMemberId) || null;
  }, [historyMemberId, memberSummaryData.rows]);

  // Reconciliation Actions
  const handleConfirmMatch = async (bankTransactionId: string, depositId: number, notes?: string) => {
    try {
      setIsProcessingRecon(true);
      setStatusMessage(null);
      const res = await fetch('/api/deposits/bank-statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reconcile_credit',
          bankTransactionId,
          depositId,
          reconciliationNotes: notes || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setStatusMessage({ type: 'error', text: json.error || 'Failed to reconcile.' });
        return;
      }
      setManualMatchCredit(null);
      setManualMatchDepositId('');
      setManualMatchNotes('');
      setStatusMessage({ type: 'success', text: json.message || 'Successfully reconciled without double-counting!' });
      await onRefreshAll();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Network error during reconciliation.' });
    } finally {
      setIsProcessingRecon(false);
    }
  };

  const handleUnlinkMatch = async (bankTransactionId: string) => {
    const confirmed = window.confirm('Unlink this reconciled bank statement credit from its matched deposit record?');
    if (!confirmed) return;
    try {
      setIsProcessingRecon(true);
      setStatusMessage(null);
      const res = await fetch('/api/deposits/bank-statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'unreconcile_credit',
          bankTransactionId,
          reason: 'Administrator unlinked reconciliation pair for re-review',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setStatusMessage({ type: 'error', text: json.error || 'Failed to unlink.' });
        return;
      }
      setStatusMessage({ type: 'success', text: 'Reconciliation match unlinked and audit logged.' });
      await onRefreshAll();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Error unlinking match.' });
    } finally {
      setIsProcessingRecon(false);
    }
  };

  const handleMarkManualReview = async (bankTransactionId: string) => {
    const note = window.prompt('Enter manual review note for this unmatched bank credit:', 'Pending member identification — do not auto-assign');
    if (note === null) return;
    try {
      setIsProcessingRecon(true);
      const res = await fetch('/api/deposits/bank-statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'mark_manual_review',
          bankTransactionId,
          reconciliationNotes: note,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setStatusMessage({ type: 'error', text: json.error || 'Failed to mark for manual review.' });
        return;
      }
      setStatusMessage({ type: 'success', text: 'Marked for manual review with audit trail.' });
      await onRefreshAll();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Error updating status.' });
    } finally {
      setIsProcessingRecon(false);
    }
  };

  // Exports
  const handleExportExcel = () => {
    const params = new URLSearchParams({
      reportType: 'member-summary',
      memberId: selectedMemberId,
      month: filterMonth,
      year: String(filterYear),
      startDate: customStartDate,
      endDate: customEndDate,
    });
    window.location.href = `/api/deposits/reports?${params.toString()}`;
  };

  const handleExportPDF = async () => {
    await exportMembersDepositSummaryPDF({
      rows: memberSummaryData.rows.map(r => ({
        memberCode: r.memberCode,
        fullName: r.fullName,
        nationalId: r.nationalId,
        transactionCount: r.transactionCount,
        totalDeposited: r.totalDeposited,
        latestDate: r.latestDate,
        reconciledCount: r.reconciledCount,
      })),
      periodLabel,
      grandTotal: memberSummaryData.grandTotalMembers,
      totalTransactions: memberSummaryData.grandTotalTransactions,
      externalTotal: memberSummaryData.externalTotal,
      externalCount: memberSummaryData.externalDeposits.length,
    });
  };

  return (
    <div className="space-y-6">
      {statusMessage && (
        <div
          className={`p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs font-semibold ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          <button onClick={() => setStatusMessage(null)} className="p-1 hover:bg-black/5 rounded-lg">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. GRAND TOTAL BANNER */}
      <div className="bg-gradient-to-r from-[#E6F4EA] via-emerald-50 to-white border border-emerald-200 rounded-2xl p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-0.5 rounded-full bg-[#0A5C36] text-white text-[10px] font-black uppercase tracking-wider">
              Reporting Period: {periodLabel}
            </span>
            <span className="text-xs font-bold text-emerald-800">
              {memberSummaryData.activeContributingMembers} / {memberSummaryData.rows.length} Members Active in Period
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-[#064E3B] font-mono tracking-tight">
            {fmtCurrency(memberSummaryData.grandTotalMembers, selectedCurrency)}
          </div>
          <p className="text-xs text-slate-600">
            Grand Total Deposited by Registered Members ({memberSummaryData.grandTotalTransactions} verified deposit transactions).
            {memberSummaryData.externalDeposits.length > 0 && (
              <span className="ml-1 text-slate-500">
                • Non-member/External deposits kept separate:{' '}
                <strong>{fmtCurrency(memberSummaryData.externalTotal, selectedCurrency)}</strong> ({memberSummaryData.externalDeposits.length} txns).
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 border border-slate-200 shadow-sm transition"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Export Excel
          </button>
          <button
            type="button"
            onClick={handleExportPDF}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 border border-slate-200 shadow-sm transition"
          >
            <FileText className="w-4 h-4 text-sky-600" /> Export PDF
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => onAddDepositForMember()}
              className="px-4 py-2 bg-[#0A5C36] hover:bg-[#064E3B] text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition"
            >
              <Plus className="w-4 h-4" /> Add Member Deposit
            </button>
          )}
        </div>
      </div>

      {/* 2. MEMBER, PERIOD & CUSTOM DATE RANGE FILTERS */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0A5C36]" /> Members&apos; Deposit Summary
            </h2>
            <p className="text-xs text-slate-500">
              Automatic aggregation of all verified deposits recorded against each registered Dreamloom shareholder-member.
            </p>
          </div>
          {(selectedMemberId !== 'All' || filterMonth !== 'All' || filterYear !== 'All' || customStartDate || customEndDate || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setSelectedMemberId('All');
                setFilterMonth('All');
                setFilterYear('All');
                setCustomStartDate('');
                setCustomEndDate('');
                setSearchQuery('');
              }}
              className="text-xs font-bold text-[#0A5C36] hover:underline self-start sm:self-auto"
            >
              Reset All Filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 pt-2 border-t border-slate-100">
          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search member or ID..."
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-emerald-500"
            />
          </div>

          {/* Individual Member */}
          <div>
            <select
              value={selectedMemberId}
              onChange={e => setSelectedMemberId(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:border-emerald-500"
            >
              <option value="All">All Registered Members ({members.length})</option>
              {members.map(m => {
                const dbId = resolveMemberDbId(m);
                const code = resolveMemberCode(m, dbId);
                return (
                  <option key={code} value={String(dbId)}>
                    {code} • {m.fullName}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Month */}
          <div>
            <select
              value={filterMonth}
              onChange={e => {
                setCustomStartDate('');
                setCustomEndDate('');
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

          {/* Year */}
          <div>
            <select
              value={filterYear}
              onChange={e => {
                setCustomStartDate('');
                setCustomEndDate('');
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

          {/* Custom Start Date */}
          <div>
            <input
              type="date"
              value={customStartDate}
              onChange={e => {
                setFilterMonth('All');
                setFilterYear('All');
                setCustomStartDate(e.target.value);
              }}
              title="Custom Start Date"
              placeholder="From Date"
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-emerald-500"
            />
          </div>

          {/* Custom End Date */}
          <div>
            <input
              type="date"
              value={customEndDate}
              onChange={e => {
                setFilterMonth('All');
                setFilterYear('All');
                setCustomEndDate(e.target.value);
              }}
              title="Custom End Date"
              placeholder="To Date"
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>
      </div>

      {/* 3. MEMBERS DEPOSIT SUMMARY TABLE */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-800">
            <thead className="bg-[#E6F4EA] border-b border-emerald-900/10 text-[#0A5C36] uppercase text-[10px] font-bold tracking-wider">
              <tr>
                <th className="p-4">Member ID</th>
                <th className="p-4">Member Name</th>
                <th className="p-4 text-right">Total Deposited</th>
                <th className="p-4 text-center">Deposit Txns</th>
                <th className="p-4">Latest Deposit Date</th>
                <th className="p-4">Reporting Period</th>
                <th className="p-4 text-center">Reconciled</th>
                <th className="p-4 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {memberSummaryData.rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-500">
                    No registered members match your search criteria.
                  </td>
                </tr>
              ) : (
                memberSummaryData.rows.map((row, idx) => (
                  <tr
                    key={row.memberId}
                    className={`${idx % 2 === 0 ? 'bg-white' : 'bg-[#F2F9F5]/60'} hover:bg-emerald-50/70 transition-colors`}
                  >
                    <td className="p-4 font-mono whitespace-nowrap">
                      <div className="font-bold text-[#0A5C36]">{row.memberCode}</div>
                      <div className="text-[10px] text-slate-400">ID: {row.nationalId}</div>
                    </td>
                    <td className="p-4 whitespace-nowrap">
                      <div className="font-bold text-slate-900">{row.fullName}</div>
                      <div className="text-[10px] text-slate-500">{row.email}</div>
                    </td>
                    <td className="p-4 text-right font-mono font-black text-slate-900 whitespace-nowrap">
                      {fmtCurrency(row.totalDeposited, selectedCurrency)}
                    </td>
                    <td className="p-4 text-center font-mono font-bold">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          row.transactionCount > 0
                            ? 'bg-emerald-100 text-emerald-900'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {row.transactionCount}
                      </span>
                    </td>
                    <td className="p-4 font-mono text-slate-700 whitespace-nowrap">
                      {row.latestDate === 'No deposits' ? (
                        <span className="text-slate-400 italic font-sans">No deposits in period</span>
                      ) : (
                        row.latestDate
                      )}
                    </td>
                    <td className="p-4 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold">
                        {periodLabel}
                      </span>
                    </td>
                    <td className="p-4 text-center whitespace-nowrap">
                      {row.transactionCount === 0 ? (
                        <span className="text-slate-400 text-[11px]">-</span>
                      ) : (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            row.reconciledCount === row.transactionCount
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {row.reconciledCount} / {row.transactionCount}
                        </span>
                      )}
                    </td>
                    <td className="p-4 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setHistoryMemberId(row.memberId)}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#0A5C36] border border-emerald-200 text-[11px] font-bold inline-flex items-center gap-1 transition"
                        >
                          <Eye className="w-3.5 h-3.5" /> History
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => onAddDepositForMember(row.member)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-emerald-600 hover:text-white text-slate-700 transition"
                            title={`Record new deposit for ${row.fullName}`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="bg-[#064E3B] text-white font-mono text-xs font-black">
              <tr>
                <td colSpan={2} className="p-4 font-sans uppercase tracking-wider">
                  Grand Total Deposited by All Members
                </td>
                <td className="p-4 text-right whitespace-nowrap">
                  {fmtCurrency(memberSummaryData.grandTotalMembers, selectedCurrency)}
                </td>
                <td className="p-4 text-center">{memberSummaryData.grandTotalTransactions}</td>
                <td colSpan={4} className="p-4 font-sans font-normal text-emerald-100 text-[11px]">
                  Period: {periodLabel}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* 4. BANK STATEMENT CREDIT RECONCILIATION WORKBENCH */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <ArrowRightLeft className="w-4 h-4 text-[#0A5C36]" /> Bank Statement Credit Reconciliation
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare imported Bank Statement Credits against Manual Member Deposit records using references, dates, and amounts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800">
              Matched: {matchedCredits.length}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800">
              Unmatched Credits: {unmatchedCredits.length}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-800">
              Suggested Matches: {reconciliationSuggestions.length}
            </span>
          </div>
        </div>

        {/* Accounting Safeguard Note */}
        <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-[11px] text-blue-900 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          <div>
            <strong>Zero Double-Counting Policy:</strong> Reconciling a <em>Bank Statement Credit</em> with a <em>Manual Deposit Record</em> links them for verification without adding the deposit twice. Unidentified bank credits are{' '}
            <strong>never</strong> automatically assigned to members — they remain in Unmatched Items for manual review.
          </div>
        </div>

        {/* Reconciliation Sub-tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          <button
            type="button"
            onClick={() => setReconTab('suggestions')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              reconTab === 'suggestions'
                ? 'bg-[#0A5C36] text-white shadow-sm'
                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Suggested Matches ({reconciliationSuggestions.length})
          </button>
          <button
            type="button"
            onClick={() => setReconTab('unmatched_credits')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              reconTab === 'unmatched_credits'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Unmatched Bank Credits ({unmatchedCredits.length})
          </button>
          <button
            type="button"
            onClick={() => setReconTab('matched')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              reconTab === 'matched'
                ? 'bg-emerald-700 text-white shadow-sm'
                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Reconciled Pairs ({matchedCredits.length})
          </button>
          <button
            type="button"
            onClick={() => setReconTab('unmatched_deposits')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              reconTab === 'unmatched_deposits'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Unreconciled Deposits ({unmatchedActiveDeposits.length})
          </button>
        </div>

        {/* Tab Content: Suggested Matches */}
        {reconTab === 'suggestions' && (
          <div className="space-y-3">
            {reconciliationSuggestions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                {bankCredits.length === 0
                  ? 'No bank statement credits imported yet. Upload a bank statement in "Bank Statement & Debit Records" to reconcile credits.'
                  : 'No automatic match suggestions pending. Check "Unmatched Bank Credits" for manual review.'}
              </div>
            ) : (
              reconciliationSuggestions.map(sug => {
                const bankCredit = bankCredits.find(c => c.id === sug.bankTransactionId);
                if (!bankCredit) return null;
                return (
                  <div
                    key={sug.bankTransactionId}
                    className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1 text-xs">
                      <div className="p-3 bg-white rounded-xl border border-slate-200">
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-sky-100 text-sky-900">
                          Bank Statement Credit
                        </span>
                        <div className="font-bold text-slate-900 mt-1">{bankCredit.description}</div>
                        <div className="font-mono text-emerald-700 font-black mt-0.5">
                          {fmtCurrency(bankCredit.creditAmount, selectedCurrency)}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                          Date: {bankCredit.transactionDateStr} • Ref: {bankCredit.reference || '-'}
                        </div>
                      </div>
                      <div className="p-3 bg-white rounded-xl border border-slate-200">
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">
                          Manual Deposit Record ({sug.depositCustomId})
                        </span>
                        <div className="font-bold text-slate-900 mt-1">{sug.depositorName}</div>
                        <div className="font-mono text-slate-900 font-black mt-0.5">
                          {fmtCurrency(sug.depositAmount, selectedCurrency)}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                          Date: {sug.depositDate} • Ref: {sug.depositReference || '-'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-start lg:items-end gap-2 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          sug.confidence === 'High'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-500 text-white'
                        }`}
                      >
                        {sug.confidence} Confidence Match
                      </span>
                      <span className="text-[11px] text-slate-600 max-w-xs lg:text-right">{sug.matchReason}</span>
                      <button
                        type="button"
                        disabled={isProcessingRecon}
                        onClick={() => handleConfirmMatch(sug.bankTransactionId, sug.depositId, sug.matchReason)}
                        className="px-4 py-2 rounded-xl bg-[#0A5C36] hover:bg-[#064E3B] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                      >
                        <Link2 className="w-3.5 h-3.5" /> Confirm Match (No Double-Count)
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab Content: Unmatched Bank Credits */}
        {reconTab === 'unmatched_credits' && (
          <div className="overflow-x-auto">
            {unmatchedCredits.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-xl">
                No unmatched bank statement credits pending review.
              </div>
            ) : (
              <table className="w-full text-left text-xs text-slate-800">
                <thead className="bg-amber-50 text-amber-900 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="p-3">Date</th>
                    <th className="p-3">Bank Description</th>
                    <th className="p-3">Reference</th>
                    <th className="p-3 text-right">Credit Amount</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-center">Manual Review Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {unmatchedCredits.map(c => (
                    <tr key={c.id} className="hover:bg-amber-50/40">
                      <td className="p-3 font-mono whitespace-nowrap">
                        <div>{c.transactionDateStr}</div>
                        <span className="text-[10px] text-slate-400">{c.id}</span>
                      </td>
                      <td className="p-3 font-semibold text-slate-900">
                        {c.description}
                        <div className="text-[10px] text-sky-700 font-bold">Source: Imported Bank Statement</div>
                      </td>
                      <td className="p-3 font-mono">{c.reference || '-'}</td>
                      <td className="p-3 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                        {fmtCurrency(c.creditAmount, selectedCurrency)}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            c.reconciliationStatus === 'Manual Review'
                              ? 'bg-purple-100 text-purple-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {c.reconciliationStatus}
                        </span>
                        {c.reconciliationNotes && (
                          <div className="text-[10px] text-slate-500 mt-0.5 max-w-[180px] truncate">{c.reconciliationNotes}</div>
                        )}
                      </td>
                      <td className="p-3 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setManualMatchCredit(c);
                              setManualMatchDepositId('');
                              setManualMatchNotes('');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#0A5C36] text-white text-[11px] font-bold hover:bg-[#064E3B] inline-flex items-center gap-1"
                          >
                            <Link2 className="w-3 h-3" /> Match Deposit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMarkManualReview(c.id)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold hover:bg-slate-200"
                          >
                            Flag Review
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Tab Content: Reconciled Pairs */}
        {reconTab === 'matched' && (
          <div className="overflow-x-auto">
            {matchedCredits.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-xl">
                No bank statement credits have been matched to member deposits yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs text-slate-800">
                <thead className="bg-emerald-50 text-emerald-900 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="p-3">Bank Credit ID & Date</th>
                    <th className="p-3">Bank Description / Ref</th>
                    <th className="p-3 text-right">Amount</th>
                    <th className="p-3">Matched Manual Deposit</th>
                    <th className="p-3">Reconciled By</th>
                    <th className="p-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matchedCredits.map(c => (
                    <tr key={c.id} className="hover:bg-emerald-50/40">
                      <td className="p-3 font-mono whitespace-nowrap">
                        <div className="font-bold text-slate-800">{c.id}</div>
                        <div className="text-[10px] text-slate-500">{c.transactionDateStr}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-900">{c.description}</div>
                        <div className="text-[10px] font-mono text-slate-500">Ref: {c.reference || '-'}</div>
                      </td>
                      <td className="p-3 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                        {fmtCurrency(c.creditAmount, selectedCurrency)}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-mono font-bold text-[11px]">
                          {c.matchedDepositRef}
                        </span>
                        {c.reconciliationNotes && (
                          <div className="text-[10px] text-slate-500 mt-0.5 max-w-xs truncate">{c.reconciliationNotes}</div>
                        )}
                      </td>
                      <td className="p-3 text-slate-600 whitespace-nowrap">
                        <div>{c.reconciledBy || '-'}</div>
                        <div className="text-[10px] text-slate-400">
                          {c.reconciledAt ? new Date(c.reconciledAt).toLocaleDateString() : ''}
                        </div>
                      </td>
                      <td className="p-3 text-center">
                        <button
                          type="button"
                          disabled={isProcessingRecon}
                          onClick={() => handleUnlinkMatch(c.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Unlink className="w-3 h-3" /> Unlink
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Tab Content: Unreconciled Manual Deposits */}
        {reconTab === 'unmatched_deposits' && (
          <div className="overflow-x-auto">
            {unmatchedActiveDeposits.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-xl">
                All active deposits are reconciled!
              </div>
            ) : (
              <table className="w-full text-left text-xs text-slate-800">
                <thead className="bg-slate-100 text-slate-700 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="p-3">Deposit ID & Date</th>
                    <th className="p-3">Depositor</th>
                    <th className="p-3">Reference</th>
                    <th className="p-3 text-right">Amount</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {unmatchedActiveDeposits.slice(0, 25).map(d => (
                    <tr key={d.id} className="hover:bg-slate-50">
                      <td className="p-3 font-mono whitespace-nowrap">
                        <div className="font-bold">{d.customId}</div>
                        <div className="text-[10px] text-slate-500">{new Date(d.date).toISOString().slice(0, 10)}</div>
                      </td>
                      <td className="p-3 font-semibold text-slate-900">
                        {d.depositorName}
                        <div className="text-[10px] text-emerald-700 font-bold">Source: Manual Deposit Record</div>
                      </td>
                      <td className="p-3 font-mono">{d.reference || '-'}</td>
                      <td className="p-3 text-right font-mono font-bold whitespace-nowrap">
                        {fmtCurrency(d.amount, selectedCurrency)}
                      </td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                          {d.reconciliationStatus}
                        </span>
                      </td>
                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => onReconcileDeposit(d)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-[#0A5C36] border border-emerald-200 hover:bg-emerald-100 text-[11px] font-bold"
                        >
                          Manual Reconcile
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* 5. INDIVIDUAL MEMBER DEPOSIT HISTORY MODAL */}
      {selectedHistoryRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-100 overflow-hidden">
            <div className="p-5 bg-gradient-to-r from-[#064E3B] to-[#0A5C36] text-white flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-emerald-200 font-bold">
                  {selectedHistoryRow.memberCode} • National ID: {selectedHistoryRow.nationalId} • Period: {periodLabel}
                </div>
                <h3 className="text-xl font-black">{selectedHistoryRow.fullName} — Deposit History</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportSingleMemberDepositsPDF({
                      memberName: selectedHistoryRow.fullName,
                      memberCode: selectedHistoryRow.memberCode,
                      periodLabel,
                      totalDeposited: selectedHistoryRow.totalDeposited,
                      rows: selectedHistoryRow.deposits.map(d => ({
                        customId: d.customId,
                        dateStr: new Date(d.date).toISOString().slice(0, 10),
                        transactionType: d.transactionType,
                        amount: Number(d.amount) || 0,
                        paymentMethod: d.paymentMethod,
                        reference: d.reference || '-',
                        reason: d.reason,
                        reconciliationStatus: d.reconciliationStatus,
                      })),
                    })
                  }
                  className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 border border-white/30"
                >
                  <FileText className="w-3.5 h-3.5" /> Export PDF
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const m = selectedHistoryRow.member;
                      setHistoryMemberId(null);
                      onAddDepositForMember(m);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-white text-[#064E3B] text-xs font-extrabold flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Deposit
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryMemberId(null)}
                  className="p-1.5 rounded-full hover:bg-white/20 text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[11px] font-bold text-emerald-800 uppercase">Total Deposited</div>
                  <div className="text-lg font-black text-[#064E3B] font-mono">
                    {fmtCurrency(selectedHistoryRow.totalDeposited, selectedCurrency)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-bold text-slate-600 uppercase">Transactions</div>
                  <div className="text-lg font-black text-slate-900 font-mono">{selectedHistoryRow.transactionCount}</div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-bold text-slate-600 uppercase">Latest Deposit Date</div>
                  <div className="text-lg font-black text-slate-900 font-mono">{selectedHistoryRow.latestDate}</div>
                </div>
              </div>

              {selectedHistoryRow.deposits.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 bg-slate-50 rounded-2xl">
                  No deposits recorded for {selectedHistoryRow.fullName} in {periodLabel}.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-xs text-slate-800">
                    <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold">
                      <tr>
                        <th className="p-3">Date & ID</th>
                        <th className="p-3">Type</th>
                        <th className="p-3">Reason / Method</th>
                        <th className="p-3">Reference</th>
                        <th className="p-3 text-right">Amount</th>
                        <th className="p-3 text-center">Status</th>
                        {canEdit && <th className="p-3 text-center">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedHistoryRow.deposits.map(dep => (
                        <tr key={dep.id} className="hover:bg-emerald-50/40">
                          <td className="p-3 font-mono whitespace-nowrap">
                            <div className="font-bold">{new Date(dep.date).toISOString().slice(0, 10)}</div>
                            <div className="text-[10px] text-slate-400">{dep.customId}</div>
                          </td>
                          <td className="p-3 font-semibold whitespace-nowrap">{dep.transactionType}</td>
                          <td className="p-3">
                            <div className="text-slate-900">{dep.reason}</div>
                            <div className="text-[10px] text-slate-500">{dep.paymentMethod} • {dep.receivingAccount}</div>
                          </td>
                          <td className="p-3 font-mono whitespace-nowrap">{dep.reference || '-'}</td>
                          <td className="p-3 text-right font-mono font-black text-[#0A5C36] whitespace-nowrap">
                            {fmtCurrency(dep.amount, selectedCurrency)}
                          </td>
                          <td className="p-3 text-center whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                dep.reconciliationStatus === 'Reconciled'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {dep.reconciliationStatus}
                            </span>
                          </td>
                          {canEdit && (
                            <td className="p-3 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setHistoryMemberId(null);
                                    onEditDeposit(dep);
                                  }}
                                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-[#0A5C36]"
                                  title="Edit Deposit (Audited)"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setHistoryMemberId(null);
                                    onReverseDeposit(dep);
                                  }}
                                  className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700"
                                  title="Reverse / Correct Deposit (Audited)"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 6. MANUAL MATCH BANK CREDIT TO DEPOSIT MODAL */}
      {manualMatchCredit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-100">
              <h3 className="font-extrabold text-slate-900 text-base">Match Bank Statement Credit to Deposit</h3>
              <button
                type="button"
                onClick={() => setManualMatchCredit(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs space-y-1">
              <div className="font-black text-sky-900 uppercase text-[10px]">Selected Bank Statement Credit</div>
              <div className="font-bold text-slate-900">{manualMatchCredit.description}</div>
              <div className="font-mono font-black text-emerald-700">
                {fmtCurrency(manualMatchCredit.creditAmount, selectedCurrency)}
              </div>
              <div className="text-[11px] text-slate-600 font-mono">
                Date: {manualMatchCredit.transactionDateStr} • Ref: {manualMatchCredit.reference || '-'}
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Select Corresponding Manual Deposit Record *
                </label>
                <select
                  value={manualMatchDepositId}
                  onChange={e => setManualMatchDepositId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-medium"
                >
                  <option value="">-- Choose an Unmatched Deposit Record --</option>
                  {deposits
                    .filter(d => !d.isReversed && !matchedDepositIdsSet.has(d.id))
                    .map(d => (
                      <option key={d.id} value={String(d.id)}>
                        {d.customId} | {new Date(d.date).toISOString().slice(0, 10)} | {d.depositorName} | KES{' '}
                        {Number(d.amount).toLocaleString()} {d.reference ? `| Ref: ${d.reference}` : ''}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Reconciliation Notes (Optional)</label>
                <input
                  type="text"
                  value={manualMatchNotes}
                  onChange={e => setManualMatchNotes(e.target.value)}
                  placeholder="e.g. Verified against Equity Bank slip & reference"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setManualMatchCredit(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!manualMatchDepositId || isProcessingRecon}
                  onClick={() =>
                    handleConfirmMatch(
                      manualMatchCredit.id,
                      Number(manualMatchDepositId),
                      manualMatchNotes
                    )
                  }
                  className="px-5 py-2 rounded-xl bg-[#0A5C36] hover:bg-[#064E3B] text-white font-bold disabled:opacity-50"
                >
                  {isProcessingRecon ? 'Linking...' : 'Confirm Reconciliation'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
