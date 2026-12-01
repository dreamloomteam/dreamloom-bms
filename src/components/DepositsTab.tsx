'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Wallet, Plus, Search, Filter, Download, FileText, CheckCircle2,
  AlertTriangle, Clock, ArrowDownCircle, RotateCcw, RotateCw, Eye,
  Edit3, Check, X, ShieldAlert, FileSpreadsheet, ExternalLink, Paperclip,
  Landmark, CreditCard, Building2, User, Calendar, Coins, ArrowUpRight, Palette,
  TrendingDown, Users, Upload, ArrowDownRight, ArrowRightLeft
} from 'lucide-react';
import MemberAutocomplete from '@/components/MemberAutocomplete';
import ActionsDropdown from '@/components/ActionsDropdown';
import BankStatementDebitsSection, {
  BankStatementImportRecord,
  BankStatementTxnRecord,
  BankStatementMetrics,
} from '@/components/BankStatementDebitsSection';
import MembersDepositSummarySection, {
  ReconciliationSuggestion,
} from '@/components/MembersDepositSummarySection';
import {
  ALL_MONTHS,
  AVAILABLE_YEARS,
  getEATISODate,
  getEATCurrentMonthName,
  getEATCurrentYear,
  matchesMonthAndYear,
  parseDateToMonthYear
} from '@/lib/dateUtils';
import * as XLSX from 'xlsx';
import { isUserAdmin } from '@/lib/session';

export interface DepositRecord {
  id: number;
  customId: string;
  date: string | Date;
  depositorName: string;
  amount: number;
  transactionType: string;
  customTransactionType?: string | null;
  reason: string;
  reference?: string | null;
  paymentMethod: string;
  receivingAccount: string;
  memberId?: number | null;
  member?: { id: number; fullName: string; phone?: string; email?: string } | null;
  allocationType?: string | null;
  allocationRef?: string | null;
  contributionId?: number | null;
  loanId?: string | null;
  projectId?: string | null;
  investmentId?: string | null;
  reconciliationStatus: 'Unreconciled' | 'Reconciled' | 'Discrepancy';
  reconciledAt?: string | null;
  reconciledBy?: string | null;
  reconciliationNotes?: string | null;
  attachmentUrl?: string | null;
  attachmentName?: string | null;
  isReversed: boolean;
  reversalReason?: string | null;
  reversedAt?: string | null;
  reversedBy?: string | null;
  createdByUser?: string | null;
  createdAt: string;
  updatedAt?: string;
}

interface DepositsTabProps {
  deposits: DepositRecord[];
  members: any[];
  loans: any[];
  projects: any[];
  investments: any[];
  canEdit: boolean;
  currentUser: any;
  onRefresh: () => Promise<void>;
  selectedCurrency?: string;
  onOpenAppearance?: () => void;
}

export const TRANSACTION_TYPES = [
  'Member Deposit',
  'Share Capital',
  'Additional Contribution',
  'Land Payment',
  'Loan Repayment',
  'Investment Income',
  'Business Income',
  'Project Funding',
  'Other',
] as const;

export const RECEIVING_ACCOUNTS = [
  'Equity Bank Kenya • A/C 1760287177880',
  'NCBA Bank Kenya • A/C 1000-DEP',
  'Co-operative Bank of Kenya',
  'M-Pesa Paybill / Till (Dreamloom Treasury)',
  'Cash in Hand / Petty Cash',
] as const;

export const PAYMENT_METHODS = [
  'M-Pesa',
  'Cash',
  'Bank Transfer',
  'Cheque',
  'Other',
] as const;

export default function DepositsTab({
  deposits,
  members,
  loans,
  projects,
  investments,
  canEdit,
  currentUser,
  onRefresh,
  selectedCurrency = 'KES',
  onOpenAppearance,
}: DepositsTabProps) {
  // Filter & Search states
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMonth, setFilterMonth] = useState<string>('All');
  const [filterYear, setFilterYear] = useState<number | string>('All');
  const [filterType, setFilterType] = useState<string>('All');
  const [filterAccount, setFilterAccount] = useState<string>('All');
  const [filterReconciliation, setFilterReconciliation] = useState<string>('All');
  const [sortBy, setSortBy] = useState<'date' | 'amount'>('date');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Modal States
  const [isEntryModalOpen, setIsEntryModalOpen] = useState(false);
  const [editingDeposit, setEditingDeposit] = useState<DepositRecord | null>(null);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [viewingDeposit, setViewingDeposit] = useState<DepositRecord | null>(null);
  const [isReconcileModalOpen, setIsReconcileModalOpen] = useState(false);
  const [reconcilingDeposit, setReconcilingDeposit] = useState<DepositRecord | null>(null);
  const [reconcileStatusInput, setReconcileStatusInput] = useState<'Reconciled' | 'Discrepancy'>('Reconciled');
  const [reconcileNotesInput, setReconcileNotesInput] = useState('');
  const [isReverseModalOpen, setIsReverseModalOpen] = useState(false);
  const [reversingDeposit, setReversingDeposit] = useState<DepositRecord | null>(null);
  const [reversalReasonInput, setReversalReasonInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedSuccess, setSubmittedSuccess] = useState(false);

  const isAdmin = isUserAdmin(currentUser);

  // Sub-section navigation inside Deposits tab (no separate sidebar modules)
  const [activeSection, setActiveSection] = useState<'register' | 'bank-statements' | 'member-summary'>('register');

  // Bank Statement & Debit Records state (Admin Only)
  const [bankImports, setBankImports] = useState<BankStatementImportRecord[]>([]);
  const [bankTransactions, setBankTransactions] = useState<BankStatementTxnRecord[]>([]);
  const [reconSuggestions, setReconSuggestions] = useState<ReconciliationSuggestion[]>([]);
  const [bankMetrics, setBankMetrics] = useState<BankStatementMetrics>({
    totalBankDebits: 0,
    totalBankCredits: 0,
    dailyDebits: 0,
    monthlyDebits: 0,
    yearlyDebits: 0,
    debitCount: 0,
    creditCount: 0,
    reconciledCreditsCount: 0,
    unmatchedCreditsCount: 0,
    importCount: 0,
  });
  const [bankBreakdowns, setBankBreakdowns] = useState<{
    daily: Array<{ date: string; debitTotal: number; debitCount: number; creditTotal: number }>;
    monthly: Array<{ monthKey: string; debitTotal: number; debitCount: number; creditTotal: number }>;
    yearly: Array<{ year: number; debitTotal: number; debitCount: number; creditTotal: number }>;
  }>({ daily: [], monthly: [], yearly: [] });
  const [isLoadingBankStatements, setIsLoadingBankStatements] = useState(false);

  const fetchBankStatements = useCallback(async () => {
    if (!isAdmin) return;
    try {
      setIsLoadingBankStatements(true);
      const res = await fetch('/api/deposits/bank-statements');
      const json = await res.json();
      if (res.ok && json.success && json.data) {
        setBankImports(json.data.imports || []);
        setBankTransactions(json.data.transactions || []);
        setReconSuggestions(json.data.reconciliationSuggestions || []);
        if (json.data.metrics) setBankMetrics(json.data.metrics);
        if (json.data.breakdowns) setBankBreakdowns(json.data.breakdowns);
      }
    } catch (err) {
      console.error('Error fetching bank statement records:', err);
    } finally {
      setIsLoadingBankStatements(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin) {
      fetchBankStatements();
    }
  }, [isAdmin, fetchBankStatements]);

  const refreshAllDepositData = useCallback(async () => {
    await Promise.all([onRefresh(), fetchBankStatements()]);
  }, [onRefresh, fetchBankStatements]);

  // Global top summary metrics obeying strict accounting rules:
  // - Member deposits = money coming in (active Deposit records only, NEVER adding bank debits or double-counting bank credits)
  // - Bank debits = money leaving company bank account (approved DEBIT statement transactions)
  // - Bank credits = imported statement credits (reference only, NOT added to deposits)
  // - Unreconciled = unreconciled active Deposits + unmatched Bank Statement Credits
  const globalDashboardMetrics = useMemo(() => {
    const memberNamesSet = new Set(members.map((m) => (m.fullName || '').trim().toLowerCase()));
    let totalMemberDeposits = 0;
    let memberDepositCount = 0;
    let totalAllActiveDeposits = 0;
    let activeDepositCount = 0;
    let unreconciledDepositsCount = 0;

    deposits.forEach((d) => {
      if (d.isReversed) return;
      const amt = Number(d.amount) || 0;
      totalAllActiveDeposits += amt;
      activeDepositCount++;

      const isMemberDeposit =
        Boolean(d.memberId) || memberNamesSet.has((d.depositorName || '').trim().toLowerCase());
      if (isMemberDeposit) {
        totalMemberDeposits += amt;
        memberDepositCount++;
      }

      if (d.reconciliationStatus !== 'Reconciled') {
        unreconciledDepositsCount++;
      }
    });

    return {
      totalMemberDeposits: Math.round(totalMemberDeposits * 100) / 100,
      memberDepositCount,
      totalAllActiveDeposits: Math.round(totalAllActiveDeposits * 100) / 100,
      activeDepositCount,
      unreconciledDepositsCount,
      totalUnreconciledTransactions: unreconciledDepositsCount + (bankMetrics.unmatchedCreditsCount || 0),
    };
  }, [deposits, members, bankMetrics.unmatchedCreditsCount]);

  // Form State
  const initialForm = {
    depositorName: '',
    date: getEATISODate(),
    amount: '',
    transactionType: 'Member Deposit',
    customTransactionType: '',
    reason: '',
    reference: '',
    paymentMethod: 'M-Pesa',
    receivingAccount: 'Equity Bank Kenya • A/C 1760287177880',
    memberId: '',
    allocationType: 'None',
    allocationRef: '',
    attachmentName: '',
    attachmentUrl: '',
  };
  const [formData, setFormData] = useState(initialForm);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  // Identify the logged in member record
  const loggedInMemberRecord = useMemo(() => {
    if (!currentUser) return null;
    const myName = (currentUser.fullName || currentUser.name || '').toLowerCase().trim();
    const myEmail = (currentUser.email || '').toLowerCase().trim();
    return members.find(
      (m) =>
        m.fullName?.toLowerCase().trim() === myName ||
        m.email?.toLowerCase().trim() === myEmail ||
        (currentUser.nationalId && m.nationalId === currentUser.nationalId)
    );
  }, [currentUser, members]);

  // Prepopulate member form when non-admin logs in
  useEffect(() => {
    if (!isAdmin && currentUser) {
      const myName = currentUser.fullName || currentUser.name || '';
      setFormData((prev) => ({
        ...prev,
        depositorName: myName,
        memberId: loggedInMemberRecord ? String(loggedInMemberRecord.id) : prev.memberId,
      }));
    }
  }, [isAdmin, currentUser, loggedInMemberRecord]);

  // Member's own active loans for repayment allocation
  const memberLoans = useMemo(() => {
    if (!currentUser) return [];
    const myName = (currentUser.fullName || currentUser.name || '').toLowerCase().trim();
    const myFirst = (currentUser.name || '').toLowerCase().trim().split(' ')[0];
    return loans.filter((l) => {
      if (l.status !== 'Active') return false;
      const borrower = (l.borrower || '').toLowerCase().trim();
      if (loggedInMemberRecord && l.memberId === loggedInMemberRecord.id) return true;
      if (borrower === myName) return true;
      if (myFirst && borrower.includes(myFirst)) return true;
      return false;
    });
  }, [loans, currentUser, loggedInMemberRecord]);

  // Check duplicate reference in real time
  useEffect(() => {
    if (!formData.reference || !formData.reference.trim()) {
      setDuplicateWarning(null);
      return;
    }
    const cleanRef = formData.reference.trim().toLowerCase();
    const match = deposits.find(
      (d) =>
        !d.isReversed &&
        d.id !== editingDeposit?.id &&
        (d.reference || '').trim().toLowerCase() === cleanRef
    );
    if (match) {
      setDuplicateWarning(
        `Warning: Reference '${formData.reference.trim()}' is already used by ${match.depositorName} for KES ${Number(match.amount).toLocaleString()} (${match.customId}). Duplicate reference is not allowed.`
      );
    } else {
      setDuplicateWarning(null);
    }
  }, [formData.reference, deposits, editingDeposit]);

  // Filtered and Sorted Deposits
  const filteredDeposits = useMemo(() => {
    return deposits
      .filter((dep) => {
        // Search
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const matchName = (dep.depositorName || '').toLowerCase().includes(q);
          const matchRef = (dep.reference || '').toLowerCase().includes(q);
          const matchId = (dep.customId || '').toLowerCase().includes(q);
          const matchReason = (dep.reason || '').toLowerCase().includes(q);
          if (!matchName && !matchRef && !matchId && !matchReason) return false;
        }

        // Period filter (Month & Year)
        if (filterMonth !== 'All' || filterYear !== 'All') {
          const dStr = typeof dep.date === 'string' ? dep.date : dep.date.toISOString();
          if (!matchesMonthAndYear(dStr, filterMonth, filterYear)) return false;
        }

        // Transaction Type filter
        if (filterType !== 'All') {
          if (dep.transactionType !== filterType) return false;
        }

        // Receiving Account filter
        if (filterAccount !== 'All') {
          if (dep.receivingAccount !== filterAccount) return false;
        }

        // Reconciliation filter
        if (filterReconciliation !== 'All') {
          if (filterReconciliation === 'Reversed') {
            if (!dep.isReversed) return false;
          } else {
            if (dep.isReversed || dep.reconciliationStatus !== filterReconciliation) return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'amount') {
          return sortOrder === 'desc' ? b.amount - a.amount : a.amount - b.amount;
        }
        const dateA = new Date(a.date).getTime();
        const dateB = new Date(b.date).getTime();
        return sortOrder === 'desc' ? dateB - dateA : dateA - dateB;
      });
  }, [
    deposits,
    searchQuery,
    filterMonth,
    filterYear,
    filterType,
    filterAccount,
    filterReconciliation,
    sortBy,
    sortOrder,
  ]);

  // Metric summaries (Dynamic based on active filters, strictly excluding reversed records)
  const metrics = useMemo(() => {
    const todayISO = getEATISODate();
    const currentMonthYear = parseDateToMonthYear(todayISO);

    let totalAmount = 0;
    let thisMonthAmount = 0;
    let todayAmount = 0;
    let totalCount = 0;
    let reconciledCount = 0;
    let unreconciledCount = 0;
    let discrepancyCount = 0;
    let reversedCount = 0;

    filteredDeposits.forEach((dep) => {
      totalCount++;
      if (dep.isReversed) {
        reversedCount++;
        return; // Exclude reversed from active monetary amounts
      }

      const amt = Number(dep.amount) || 0;
      totalAmount += amt;

      const depDate = new Date(dep.date);
      const depDateISO = depDate.toISOString().slice(0, 10);
      const depMonthYear = parseDateToMonthYear(depDate.toISOString());

      if (
        currentMonthYear &&
        depMonthYear &&
        currentMonthYear.monthIdx === depMonthYear.monthIdx &&
        currentMonthYear.year === depMonthYear.year
      ) {
        thisMonthAmount += amt;
      }

      if (depDateISO === todayISO) {
        todayAmount += amt;
      }

      if (dep.reconciliationStatus === 'Reconciled') reconciledCount++;
      else if (dep.reconciliationStatus === 'Discrepancy') discrepancyCount++;
      else unreconciledCount++;
    });

    return {
      totalAmount,
      thisMonthAmount,
      todayAmount,
      totalCount,
      activeCount: totalCount - reversedCount,
      reconciledCount,
      unreconciledCount,
      discrepancyCount,
      reversedCount,
    };
  }, [filteredDeposits]);

  // Open Add Modal
  const handleOpenAddModal = () => {
    setEditingDeposit(null);
    setFormData(initialForm);
    setDuplicateWarning(null);
    setIsEntryModalOpen(true);
  };

  // Open Add Modal pre-populated for a specific member (used from Members' Deposit Summary)
  const handleOpenAddModalForMember = (member?: any) => {
    setEditingDeposit(null);
    const resolvedMemberId =
      member?.dbId !== undefined && member?.dbId !== null
        ? String(member.dbId)
        : typeof member?.id === 'number'
        ? String(member.id)
        : String(member?.id || '').replace(/\D/g, '');
    setFormData({
      ...initialForm,
      depositorName: member?.fullName || '',
      memberId: resolvedMemberId || '',
      transactionType: 'Member Deposit',
    });
    setDuplicateWarning(null);
    setIsEntryModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEditModal = (deposit: DepositRecord) => {
    if (deposit.isReversed) {
      alert('Cannot edit a reversed deposit record. Please refer to audit log for history.');
      return;
    }
    setEditingDeposit(deposit);
    setFormData({
      depositorName: deposit.depositorName,
      date: deposit.date ? new Date(deposit.date).toISOString().slice(0, 10) : getEATISODate(),
      amount: String(deposit.amount),
      transactionType: deposit.transactionType || 'Member Deposit',
      customTransactionType: deposit.customTransactionType || '',
      reason: deposit.reason || '',
      reference: deposit.reference || '',
      paymentMethod: deposit.paymentMethod || 'M-Pesa',
      receivingAccount: deposit.receivingAccount || 'Equity Bank Kenya • A/C 1760287177880',
      memberId: deposit.memberId ? String(deposit.memberId) : '',
      allocationType: deposit.allocationType || 'None',
      allocationRef: deposit.allocationRef || '',
      attachmentName: deposit.attachmentName || '',
      attachmentUrl: deposit.attachmentUrl || '',
    });
    setDuplicateWarning(null);
    setIsEntryModalOpen(true);
  };

  // Submit Add / Edit
  const handleSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.depositorName.trim()) {
      alert('Please enter depositor name');
      return;
    }
    const amt = parseFloat(formData.amount);
    if (!formData.amount || isNaN(amt) || amt <= 0) {
      alert('Validation Error: AMOUNT DEPOSITED (KES) is mandatory and must be a valid positive amount greater than zero (both whole numbers and decimal amounts are accepted).');
      return;
    }
    if (duplicateWarning) {
      alert('Cannot save: A duplicate reference number was detected. Please verify reference.');
      return;
    }

    try {
      setIsSubmitting(true);
      const payload: any = {
        userEmail: currentUser?.email || 'admin@dreamloom.co.ke',
        userName: currentUser?.name || 'Administrator',
        depositorName: formData.depositorName.trim(),
        date: formData.date,
        amount: amt,
        transactionType: formData.transactionType,
        customTransactionType: formData.transactionType === 'Other' ? formData.customTransactionType : null,
        reason: formData.reason.trim(),
        reference: formData.reference.trim() || null,
        paymentMethod: formData.paymentMethod,
        receivingAccount: formData.receivingAccount,
        memberId: formData.memberId ? Number(formData.memberId) : null,
        allocationType: formData.allocationType,
        allocationRef: formData.allocationRef || null,
        attachmentName: formData.attachmentName || null,
        attachmentUrl: formData.attachmentUrl || null,
      };

      // Set specific allocation ids
      if (formData.allocationType === 'Loan' && formData.allocationRef) {
        payload.loanId = formData.allocationRef;
      } else if (formData.allocationType === 'Project' && formData.allocationRef) {
        payload.projectId = formData.allocationRef;
      } else if (formData.allocationType === 'Investment' && formData.allocationRef) {
        payload.investmentId = formData.allocationRef;
      }

      let res;
      if (editingDeposit) {
        payload.id = editingDeposit.id;
        res = await fetch('/api/deposits', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then((r) => r.json());
      } else {
        res = await fetch('/api/deposits', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then((r) => r.json());
      }

      if (!res.success) {
        alert(res.error || 'Failed to save deposit');
        return;
      }

      setIsEntryModalOpen(false);
      await refreshAllDepositData();
    } catch (err: any) {
      alert('Error saving deposit: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Reconcile Handler
  const handleOpenReconcileModal = (deposit: DepositRecord) => {
    setReconcilingDeposit(deposit);
    setReconcileStatusInput(deposit.reconciliationStatus === 'Discrepancy' ? 'Discrepancy' : 'Reconciled');
    setReconcileNotesInput(deposit.reconciliationNotes || '');
    setIsReconcileModalOpen(true);
  };

  const handleSubmitReconcile = async () => {
    if (!reconcilingDeposit) return;
    try {
      setIsSubmitting(true);
      const res = await fetch('/api/deposits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reconcile',
          depositId: reconcilingDeposit.id,
          reconciliationStatus: reconcileStatusInput,
          reconciliationNotes: reconcileNotesInput.trim(),
          userEmail: currentUser?.email,
          userName: currentUser?.name,
        }),
      }).then((r) => r.json());

      if (!res.success) {
        alert(res.error || 'Failed to update reconciliation');
        return;
      }

      setIsReconcileModalOpen(false);
      await refreshAllDepositData();
    } catch (err: any) {
      alert('Error reconciling deposit: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Reverse Handler
  const handleOpenReverseModal = (deposit: DepositRecord) => {
    setReversingDeposit(deposit);
    setReversalReasonInput('');
    setIsReverseModalOpen(true);
  };

  const handleSubmitReverse = async () => {
    if (!reversingDeposit) return;
    if (!reversalReasonInput.trim()) {
      alert('Please state a valid reason for reversing this financial transaction.');
      return;
    }
    try {
      setIsSubmitting(true);
      const res = await fetch('/api/deposits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reverse',
          depositId: reversingDeposit.id,
          reversalReason: reversalReasonInput.trim(),
          userEmail: currentUser?.email,
          userName: currentUser?.name,
        }),
      }).then((r) => r.json());

      if (!res.success) {
        alert(res.error || 'Failed to reverse deposit');
        return;
      }

      setIsReverseModalOpen(false);
      await refreshAllDepositData();
    } catch (err: any) {
      alert('Error reversing deposit: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Export to Excel
  const handleExportExcel = () => {
    const dataToExport = filteredDeposits.map((d) => ({
      'Transaction ID': d.customId,
      Date: new Date(d.date).toISOString().slice(0, 10),
      'Depositor Name': d.depositorName,
      'Amount (KES)': d.amount,
      'Transaction Type': d.transactionType,
      'Receiving Account': d.receivingAccount,
      'Payment Method': d.paymentMethod,
      Reference: d.reference || '-',
      Description: d.reason,
      'Allocation Type': d.allocationType || 'None',
      'Allocation Ref': d.allocationRef || '-',
      'Reconciliation Status': d.isReversed ? 'REVERSED' : d.reconciliationStatus,
      'Reconciled By': d.reconciledBy || '-',
      'Reconciliation Notes': d.reconciliationNotes || '-',
      'Recorded By': d.createdByUser || '-',
    }));

    const worksheet = XLSX.utils.json_to_sheet(dataToExport);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Deposits');
    XLSX.writeFile(workbook, `Dreamloom_Deposits_Register_${getEATISODate()}.xlsx`);
  };

  // Export to PDF / Print
  const handleExportPDF = () => {
    window.print();
  };

  // Member-Specific Deposit Submission Handler
  const handleMemberSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(formData.amount);
    if (!formData.amount || isNaN(amt) || amt <= 0) {
      alert('Validation Error: AMOUNT DEPOSITED (KES) is mandatory and must be a valid positive amount greater than zero.');
      return;
    }
    if (duplicateWarning) {
      alert('Cannot save: A duplicate reference number was detected. Please verify reference.');
      return;
    }

    try {
      setIsSubmitting(true);
      const myName = currentUser?.fullName || currentUser?.name || 'Verified Member';
      const payload: any = {
        userEmail: currentUser?.email,
        userName: myName,
        depositorName: myName,
        date: formData.date,
        amount: amt,
        transactionType: formData.transactionType,
        customTransactionType: formData.transactionType === 'Other' ? formData.customTransactionType : null,
        reason: formData.reason.trim(),
        reference: formData.reference.trim() || null,
        paymentMethod: formData.paymentMethod,
        receivingAccount: formData.receivingAccount,
        memberId: loggedInMemberRecord ? loggedInMemberRecord.id : null,
        allocationType: formData.allocationType,
        allocationRef: formData.allocationRef || null,
        attachmentName: formData.attachmentName || null,
        attachmentUrl: formData.attachmentUrl || null,
      };

      if (formData.allocationType === 'Loan' && formData.allocationRef) {
        payload.loanId = formData.allocationRef;
      } else if (formData.allocationType === 'Project' && formData.allocationRef) {
        payload.projectId = formData.allocationRef;
      } else if (formData.allocationType === 'Investment' && formData.allocationRef) {
        payload.investmentId = formData.allocationRef;
      }

      const res = await fetch('/api/deposits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then((r) => r.json());

      if (!res.success) {
        alert(res.error || 'Failed to submit deposit entry');
        return;
      }

      // Success! Reset form and show prominent confirmation message
      setFormData({
        ...initialForm,
        depositorName: myName,
        memberId: loggedInMemberRecord ? String(loggedInMemberRecord.id) : '',
      });
      setSubmittedSuccess(true);
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err: any) {
      alert('Error submitting deposit: ' + (err.message || 'Network error'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // =========================================================================
  // TASK 1: DEPOSIT PAGE – MEMBER VIEW
  // When any ordinary member logs into Dreamloom Financial and opens the Deposit tab:
  // - Display ONLY the Deposit Entry screen.
  // - Do not display the full Deposit Register.
  // - Do not display other members' deposits.
  // - Do not display financial summaries, transaction histories, reconciliation
  //   information or administrative controls.
  // - Members must only be able to submit their own deposit entries.
  // - Prominently display confirmation message upon save:
  //     YOUR DEPOSIT RECEIVED SUCCESSFULLY
  //     THANKYOU FOR TRUSTING DREAMLOOM HOLDING LIMITED
  // =========================================================================
  if (!isAdmin) {
    return (
      <div className="space-y-6 max-w-3xl mx-auto pb-12">
        {/* Member Header Banner */}
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#064E3B] via-[#0A5C36] to-[#2E9E5B] p-6 md:p-8 text-white shadow-xl">
          <div className="absolute -right-20 -bottom-24 w-80 h-80 rounded-full bg-white/10 blur-2xl pointer-events-none" />
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center shrink-0 border border-white/30 shadow-inner">
                <Landmark className="w-8 h-8 text-white" />
              </div>
              <div>
                <h1 className="text-2xl md:text-3xl font-black text-white tracking-tight">Deposit Entry</h1>
                <p className="text-xs md:text-sm text-emerald-100 font-medium mt-0.5">Dreamloom Holding Limited Treasury Inflow & Direct Ledger Submission</p>
              </div>
            </div>

            <div className="bg-white/15 backdrop-blur-md border border-white/25 rounded-2xl px-4 py-2 text-xs text-emerald-100 flex items-center gap-2.5">
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-300 animate-pulse" />
              <div>
                <span className="font-bold text-white block">{currentUser?.fullName || currentUser?.name || 'Verified Member'}</span>
                <span className="text-[11px] opacity-90">{currentUser?.email}</span>
              </div>
            </div>
          </div>
        </div>

        {/* PROMINENT CONFIRMATION MESSAGE ON SUCCESSFUL SAVE */}
        {submittedSuccess && (
          <div className="bg-emerald-50 border-2 border-emerald-500 rounded-3xl p-8 shadow-xl text-center space-y-4 animate-in fade-in zoom-in-95 duration-300">
            <div className="w-16 h-16 bg-[#0A5C36] text-white rounded-full flex items-center justify-center mx-auto shadow-md">
              <CheckCircle2 className="w-10 h-10 stroke-[2.5]" />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl sm:text-3xl font-black text-[#0A5C36] tracking-tight uppercase">
                YOUR DEPOSIT RECEIVED SUCCESSFULLY
              </h2>
              <p className="text-base sm:text-lg font-black text-emerald-900 uppercase tracking-wide">
                THANKYOU FOR TRUSTING DREAMLOOM HOLDING LIMITED
              </p>
            </div>
            <p className="text-xs text-slate-600 max-w-md mx-auto">
              Your deposit transaction has been permanently saved to the official Dreamloom company records.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setSubmittedSuccess(false);
                  setFormData({
                    ...initialForm,
                    depositorName: currentUser?.fullName || currentUser?.name || '',
                    memberId: loggedInMemberRecord ? String(loggedInMemberRecord.id) : '',
                  });
                }}
                className="px-6 py-2.5 bg-[#0A5C36] hover:bg-[#064E3B] text-white font-bold text-xs rounded-xl shadow transition cursor-pointer"
              >
                Submit Another Deposit Entry
              </button>
            </div>
          </div>
        )}

        {/* DEPOSIT ENTRY SCREEN */}
        <div className="bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6 text-slate-900">
          <div className="pb-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-[#0A5C36]">
                <Wallet className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Deposit Entry Form</h3>
                <p className="text-xs text-slate-500">Official company inflow recording and automatic ledger assignment</p>
              </div>
            </div>
            <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
              Member Portal
            </span>
          </div>

          <form onSubmit={handleMemberSubmitDeposit} className="space-y-4">
            {/* Row 1: Depositor Name (LOCKED to logged-in member) & Date */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Depositor Name / Member Identity <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    readOnly
                    value={currentUser?.fullName || currentUser?.name || ''}
                    className="w-full bg-slate-100 border border-slate-300 text-slate-800 rounded-xl px-3 py-2 text-xs font-bold cursor-not-allowed select-none"
                  />
                  <div className="absolute right-3 top-2 flex items-center gap-1 text-[11px] font-semibold text-emerald-800 select-none">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Locked</span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Locked to your verified member profile. Submissions under another member are prohibited.
                </p>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Deposit Date <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={formData.date}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-mono font-medium focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {/* Highlighted Mandatory AMOUNT DEPOSITED (KES) */}
            <div className="bg-emerald-50/70 p-4 rounded-2xl border-2 border-emerald-500/40 shadow-sm space-y-1.5">
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1">
                <label className="text-xs font-black uppercase tracking-wider text-emerald-950 flex items-center gap-1.5">
                  <Coins className="w-4 h-4 text-[#0A5C36]" /> AMOUNT DEPOSITED (KES) <span className="text-rose-600 font-bold">* MANDATORY</span>
                </label>
                <span className="text-[10px] text-emerald-800 font-mono font-medium">Whole numbers & decimals accepted</span>
              </div>
              <div className="relative">
                <span className="absolute left-3.5 top-2.5 text-sm font-bold font-mono text-[#0A5C36] select-none">KES</span>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  placeholder="0.00"
                  value={formData.amount}
                  onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                  className="w-full bg-white border border-emerald-300 rounded-xl pl-14 pr-4 py-2.5 text-base text-slate-900 font-mono font-black tracking-tight focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 shadow-sm"
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Must be greater than zero. Recorded persistently to official company database.
              </p>
            </div>

            {/* Row 2: Transaction Type & Payment Method */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Transaction Type <span className="text-rose-500">*</span>
                </label>
                <select
                  value={formData.transactionType}
                  onChange={(e) => setFormData({ ...formData, transactionType: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer"
                >
                  {TRANSACTION_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Payment Method <span className="text-rose-500">*</span>
                </label>
                <select
                  value={formData.paymentMethod}
                  onChange={(e) => setFormData({ ...formData, paymentMethod: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer"
                >
                  {PAYMENT_METHODS.map((pm) => (
                    <option key={pm} value={pm}>{pm}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Optional Custom Type if 'Other' */}
            {formData.transactionType === 'Other' && (
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Custom Transaction Classification
                </label>
                <input
                  type="text"
                  placeholder="Specify classification (e.g. Grant, Equipment Sale, Refund)..."
                  value={formData.customTransactionType}
                  onChange={(e) => setFormData({ ...formData, customTransactionType: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500"
                />
              </div>
            )}

            {/* Row 3: Receiving Account */}
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Receiving Company Account <span className="text-rose-500">*</span>
              </label>
              <select
                value={formData.receivingAccount}
                onChange={(e) => setFormData({ ...formData, receivingAccount: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer"
              >
                {RECEIVING_ACCOUNTS.map((acc) => (
                  <option key={acc} value={acc}>{acc}</option>
                ))}
              </select>
            </div>

            {/* Row 4: External Reference & Duplicate Warning */}
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Reference Number (M-Pesa / Bank Ref / Receipt Slip)
              </label>
              <input
                type="text"
                placeholder="e.g. QK89123456 or EQ-TXN-9981"
                value={formData.reference}
                onChange={(e) => setFormData({ ...formData, reference: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-mono uppercase font-bold focus:outline-none focus:border-emerald-500"
              />
              {duplicateWarning && (
                <div className="mt-1.5 p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs flex items-start gap-1.5 font-sans">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                  <span>{duplicateWarning}</span>
                </div>
              )}
            </div>

            {/* Row 5: Reason / Description */}
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Reason / Description <span className="text-rose-500">*</span>
              </label>
              <textarea
                required
                rows={2}
                placeholder="Explain the purpose of this deposit..."
                value={formData.reason}
                onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500"
              />
            </div>

            {/* Row 6: Financial Allocation (Filtered to Member's own active loans) */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#0A5C36]">
                <ShieldAlert className="w-3.5 h-3.5" /> Financial Integration & Allocation (Optional)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-600 font-medium block mb-1">Allocate To Module:</label>
                  <select
                    value={formData.allocationType}
                    onChange={(e) => setFormData({ ...formData, allocationType: e.target.value, allocationRef: '' })}
                    className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                  >
                    <option value="None">None (Unallocated Inflow)</option>
                    <option value="Contribution">Monthly Contribution</option>
                    <option value="Loan">Loan Repayment</option>
                    <option value="Project">Project Funding</option>
                    <option value="Investment">Investment Return</option>
                    <option value="Land">Land Purchase (Mawega)</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] text-slate-600 font-medium block mb-1">Target Identifier / Reference:</label>
                  {formData.allocationType === 'Loan' ? (
                    <select
                      value={formData.allocationRef}
                      onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                      className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                    >
                      <option value="">-- Select Your Active Loan --</option>
                      {memberLoans.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.id} - {l.borrower} (Bal: KES {Number(l.balance || 0).toLocaleString()})
                        </option>
                      ))}
                      {memberLoans.length === 0 && (
                        <option disabled value="">No active loans found under your account</option>
                      )}
                    </select>
                  ) : formData.allocationType === 'Contribution' ? (
                    <select
                      value={formData.allocationRef}
                      onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                      className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                    >
                      <option value="">-- Select Month / Cycle --</option>
                      {ALL_MONTHS.map((m) => (
                        <option key={m} value={`${m} 2026`}>{m} 2026</option>
                      ))}
                    </select>
                  ) : formData.allocationType === 'Project' ? (
                    <select
                      value={formData.allocationRef}
                      onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                      className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                    >
                      <option value="">-- Select Project --</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.name}>{p.name} ({p.id})</option>
                      ))}
                    </select>
                  ) : formData.allocationType === 'Investment' ? (
                    <select
                      value={formData.allocationRef}
                      onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                      className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                    >
                      <option value="">-- Select Investment Asset --</option>
                      {investments.map((inv) => (
                        <option key={inv.id} value={inv.asset}>{inv.asset} ({inv.type})</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      placeholder="Optional parcel or note..."
                      value={formData.allocationRef}
                      onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                      className="w-full bg-white border border-slate-200 text-slate-900 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Row 7: Attachment Reference / Name */}
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Attachment Reference (Bank Slip / M-Pesa Confirmation Screenshot)
              </label>
              <input
                type="text"
                placeholder="e.g. MPesa_Confirmation_QK89123456.png or Bank_Slip_Scan.pdf"
                value={formData.attachmentName}
                onChange={(e) => setFormData({ ...formData, attachmentName: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500"
              />
            </div>

            {/* Submit Button (Disables during submit to prevent duplicate submissions) */}
            <div className="pt-3 border-t border-slate-200 flex justify-end">
              <button
                type="submit"
                disabled={isSubmitting || !!duplicateWarning}
                className="w-full sm:w-auto px-6 py-3 bg-[#0A5C36] hover:bg-[#047857] disabled:opacity-50 text-white rounded-xl text-sm font-bold transition flex items-center justify-center gap-2 shadow-md cursor-pointer disabled:cursor-not-allowed"
              >
                <Check className="w-4 h-4" />
                {isSubmitting ? 'Recording Deposit...' : 'Submit Deposit Entry'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* --------------------------------------------------------------------- */}
      {/* 0. HERO GREEN WAVE BANNER                                             */}
      {/* --------------------------------------------------------------------- */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#064E3B] via-[#0A5C36] to-[#2E9E5B] p-6 md:p-8 text-white shadow-xl">
        <div className="absolute -right-20 -bottom-24 w-80 h-80 rounded-full bg-white/10 blur-2xl pointer-events-none" />
        <div className="absolute top-0 right-1/4 w-96 h-28 bg-emerald-400/15 blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center shrink-0 border border-white/30 shadow-inner">
              <Landmark className="w-8 h-8 text-white" />
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-black text-white tracking-tight">Deposits & Treasury Inflow</h1>
              <p className="text-xs md:text-sm text-emerald-100 font-medium mt-0.5">Official treasury register of all capital, project funds, and financial deposits</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onOpenAppearance && (
              <button
                type="button"
                onClick={onOpenAppearance}
                className="bg-white/20 hover:bg-white/30 border border-white/40 text-white font-bold text-xs px-4 py-2.5 rounded-2xl shadow-sm flex items-center gap-2 transition active:scale-95"
                title="Customise Deposits Appearance"
              >
                <Palette className="w-4 h-4 text-emerald-200" />
                <span>Appearance</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveSection('bank-statements')}
              className="bg-white/15 hover:bg-white/25 border border-white/35 text-white font-bold text-xs px-4 py-2.5 rounded-2xl shadow-sm flex items-center gap-2 transition active:scale-95"
            >
              <Upload className="w-4 h-4 text-emerald-200" />
              <span>Import Statement</span>
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={handleOpenAddModal}
                className="bg-white hover:bg-slate-50 text-[#064E3B] font-extrabold text-sm px-5 py-2.5 rounded-2xl shadow-md hover:shadow-lg flex items-center gap-2 transition active:scale-95"
              >
                <Plus className="w-4 h-4 text-[#064E3B] stroke-[3]" />
                <span>Record Deposit</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* 1. TOP ACCOUNTING SUMMARY CARDS (STRICT SEPARATION OF INFLOW/OUTFLOW) */}
      {/* --------------------------------------------------------------------- */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* CARD 1: Total Member Deposits (Money Coming In) */}
        <div
          onClick={() => setActiveSection('member-summary')}
          className="bg-white border border-emerald-200 hover:border-emerald-400 rounded-2xl p-4 shadow-sm flex items-center gap-3 cursor-pointer transition"
        >
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0 text-[#0A5C36]">
            <Wallet className="w-5 h-5 text-[#0A5C36]" />
          </div>
          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider block">Total Member Deposits</span>
            <span className="text-base sm:text-lg font-black text-slate-900 block leading-tight font-mono whitespace-nowrap mt-0.5">
              {selectedCurrency}{' '}
              {globalDashboardMetrics.totalMemberDeposits.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
            <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1 mt-0.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />{' '}
              <span className="truncate">
                {globalDashboardMetrics.memberDepositCount} member txns • Inflow only
              </span>
            </span>
          </div>
        </div>

        {/* CARD 2: Total Bank Debits (Money Leaving Company Account) */}
        <div
          onClick={() => setActiveSection('bank-statements')}
          className="bg-white border border-rose-200 hover:border-rose-400 rounded-2xl p-4 shadow-sm flex items-center gap-3 cursor-pointer transition"
        >
          <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0 text-rose-600">
            <TrendingDown className="w-5 h-5 text-rose-600" />
          </div>
          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-bold text-rose-800 uppercase tracking-wider block">Total Bank Debits</span>
            <span className="text-base sm:text-lg font-black text-rose-700 block leading-tight font-mono whitespace-nowrap mt-0.5">
              {selectedCurrency}{' '}
              {bankMetrics.totalBankDebits.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
            <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1 mt-0.5">
              <ArrowDownRight className="w-3.5 h-3.5 text-rose-600 shrink-0" />{' '}
              <span className="truncate">
                {bankMetrics.debitCount} bank debit(s) • Outflow
              </span>
            </span>
          </div>
        </div>

        {/* CARD 3: Total Bank Credits (Imported Statement Reference — Not Double-Counted) */}
        <div
          onClick={() => setActiveSection('bank-statements')}
          className="bg-white border border-sky-200 hover:border-sky-400 rounded-2xl p-4 shadow-sm flex items-center gap-3 cursor-pointer transition"
        >
          <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-100 flex items-center justify-center shrink-0 text-sky-600">
            <ArrowUpRight className="w-5 h-5 text-sky-600" />
          </div>
          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-bold text-sky-800 uppercase tracking-wider block">Total Bank Credits</span>
            <span className="text-base sm:text-lg font-black text-slate-900 block leading-tight font-mono whitespace-nowrap mt-0.5">
              {bankMetrics.creditCount > 0
                ? `${selectedCurrency} ${bankMetrics.totalBankCredits.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`
                : `${selectedCurrency} 0.00`}
            </span>
            <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1 mt-0.5">
              <Landmark className="w-3.5 h-3.5 text-sky-600 shrink-0" />{' '}
              <span className="truncate">
                {bankMetrics.creditCount > 0
                  ? `${bankMetrics.reconciledCreditsCount}/${bankMetrics.creditCount} matched (stmt ref)`
                  : 'From imported statements'}
              </span>
            </span>
          </div>
        </div>

        {/* CARD 4: Unreconciled Transactions */}
        <div
          onClick={() => setActiveSection('member-summary')}
          className="bg-white border border-amber-200 hover:border-amber-400 rounded-2xl p-4 shadow-sm flex items-center gap-3 cursor-pointer transition"
        >
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center shrink-0 text-amber-600">
            <ArrowRightLeft className="w-5 h-5 text-amber-600" />
          </div>
          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">Unreconciled Transactions</span>
            <span className="text-base sm:text-lg font-black text-slate-900 block leading-tight font-mono mt-0.5">
              {globalDashboardMetrics.totalUnreconciledTransactions}
            </span>
            <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1 mt-0.5">
              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />{' '}
              <span className="truncate">
                {globalDashboardMetrics.unreconciledDepositsCount} deposits • {bankMetrics.unmatchedCreditsCount} stmt credits
              </span>
            </span>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* 1B. INTERNAL SECTION NAVIGATION (NO SEPARATE SIDEBAR MODULES)         */}
      {/* --------------------------------------------------------------------- */}
      <div className="bg-white border border-slate-200 rounded-2xl p-2 shadow-sm flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setActiveSection('register')}
          className={`flex-1 min-w-[180px] px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition ${
            activeSection === 'register'
              ? 'bg-[#0A5C36] text-white shadow-md'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Landmark className="w-4 h-4" />
          <span>Deposit Register</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
              activeSection === 'register' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {globalDashboardMetrics.activeDepositCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('bank-statements')}
          className={`flex-1 min-w-[220px] px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition ${
            activeSection === 'bank-statements'
              ? 'bg-[#0A5C36] text-white shadow-md'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <TrendingDown className="w-4 h-4" />
          <span>Bank Statement &amp; Debit Records</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
              activeSection === 'bank-statements' ? 'bg-white/20 text-white' : 'bg-rose-50 text-rose-700'
            }`}
          >
            {bankMetrics.debitCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('member-summary')}
          className={`flex-1 min-w-[220px] px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition ${
            activeSection === 'member-summary'
              ? 'bg-[#0A5C36] text-white shadow-md'
              : 'text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Members&apos; Deposit Summary</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
              activeSection === 'member-summary' ? 'bg-white/20 text-white' : 'bg-emerald-50 text-emerald-800'
            }`}
          >
            {members.length}
          </span>
        </button>
      </div>

      {/* SECTION 1: BANK STATEMENT & DEBIT RECORDS */}
      {activeSection === 'bank-statements' && (
        <BankStatementDebitsSection
          imports={bankImports}
          transactions={bankTransactions}
          metrics={bankMetrics}
          breakdowns={bankBreakdowns}
          isLoading={isLoadingBankStatements}
          selectedCurrency={selectedCurrency}
          onRefresh={refreshAllDepositData}
        />
      )}

      {/* SECTION 2: MEMBERS' DEPOSIT SUMMARY & RECONCILIATION */}
      {activeSection === 'member-summary' && (
        <MembersDepositSummarySection
          members={members}
          deposits={deposits}
          bankTransactions={bankTransactions}
          reconciliationSuggestions={reconSuggestions}
          canEdit={canEdit}
          selectedCurrency={selectedCurrency}
          onAddDepositForMember={handleOpenAddModalForMember}
          onEditDeposit={handleOpenEditModal}
          onReverseDeposit={handleOpenReverseModal}
          onReconcileDeposit={handleOpenReconcileModal}
          onRefreshAll={refreshAllDepositData}
        />
      )}

      {/* EXISTING SECTION: FULL DEPOSIT REGISTER (100% PRESERVED) */}
      {activeSection === 'register' && (
      <>
      {/* --------------------------------------------------------------------- */}
      {/* 2. FILTER & CONTROLS TOOLBAR */}
      {/* --------------------------------------------------------------------- */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-extrabold text-slate-900 text-base flex items-center gap-2">
                <Landmark className="w-4 h-4 text-[#0A5C36]" /> Deposits & Financial Inflow Register
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-[#0A5C36]">
                Official Treasury
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Central ledger of money received with automatic classification, bank/M-Pesa reconciliation, and anti-duplication protection.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={async () => {
                setIsRefreshing(true);
                await onRefresh();
                setIsRefreshing(false);
              }}
              className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-slate-200 transition shadow-sm"
              title="Refresh deposits from database"
            >
              <RotateCw className={`w-3.5 h-3.5 text-emerald-600 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
            </button>

            <button
              onClick={handleExportExcel}
              className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-slate-200 transition shadow-sm"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> Export Excel
            </button>

            <button
              onClick={handleExportPDF}
              className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-slate-200 transition shadow-sm"
            >
              <FileText className="w-3.5 h-3.5 text-sky-600" /> Export PDF
            </button>

            {canEdit && (
              <button
                onClick={handleOpenAddModal}
                className="px-4 py-1.5 bg-[#0A5C36] hover:bg-[#047857] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition"
              >
                <Plus className="w-4 h-4" /> Record New Deposit
              </button>
            )}
          </div>
        </div>

        {/* Filter Dropdowns */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 pt-3 border-t border-slate-100">
          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, ref, ID..."
              className="w-full bg-slate-50 border border-slate-200 text-slate-900 placeholder-slate-400 rounded-xl pl-8 pr-3 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500 shadow-sm"
            />
          </div>

          {/* Month */}
          <div>
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer shadow-sm"
            >
              <option value="All">All Months</option>
              {ALL_MONTHS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          {/* Year */}
          <div>
            <select
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value === 'All' ? 'All' : parseInt(e.target.value, 10))}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none focus:border-emerald-500 cursor-pointer shadow-sm"
            >
              <option value="All">All Years</option>
              {AVAILABLE_YEARS.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>

          {/* Transaction Type */}
          <div>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer shadow-sm"
            >
              <option value="All">All Types</option>
              {TRANSACTION_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>

          {/* Receiving Account */}
          <div>
            <select
              value={filterAccount}
              onChange={(e) => setFilterAccount(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer shadow-sm"
            >
              <option value="All">All Receiving Accounts</option>
              {RECEIVING_ACCOUNTS.map((acc) => (
                <option key={acc} value={acc}>{acc}</option>
              ))}
            </select>
          </div>

          {/* Reconciliation Status */}
          <div>
            <select
              value={filterReconciliation}
              onChange={(e) => setFilterReconciliation(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer shadow-sm"
            >
              <option value="All">All Reconciliation</option>
              <option value="Unreconciled">Unreconciled</option>
              <option value="Reconciled">Reconciled</option>
              <option value="Discrepancy">Discrepancy</option>
              <option value="Reversed">Reversed Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* 3. DEPOSITS REGISTER TABLE */}
      {/* --------------------------------------------------------------------- */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-800">
            <thead className="bg-[#E6F4EA] border-b border-emerald-900/10 text-[#0A5C36] uppercase text-[11px] font-bold tracking-wider">
              <tr>
                <th
                  onClick={() => {
                    if (sortBy === 'date') setSortOrder(sortOrder === 'desc' ? 'asc' : 'desc');
                    else { setSortBy('date'); setSortOrder('desc'); }
                  }}
                  className="p-4 cursor-pointer hover:text-emerald-900 transition font-bold"
                >
                  Date {sortBy === 'date' && (sortOrder === 'desc' ? '▼' : '▲')}
                </th>
                <th className="p-4 font-bold">Depositor Name</th>
                <th className="p-4 font-bold">Transaction Type</th>
                <th className="p-4 font-bold">Reason / Description</th>
                <th
                  onClick={() => {
                    if (sortBy === 'amount') setSortOrder(sortOrder === 'desc' ? 'asc' : 'desc');
                    else { setSortBy('amount'); setSortOrder('desc'); }
                  }}
                  className="p-4 text-right cursor-pointer hover:text-emerald-900 transition font-bold"
                >
                  Amount (KES) {sortBy === 'amount' && (sortOrder === 'desc' ? '▼' : '▲')}
                </th>
                <th className="p-4 font-bold">Payment Method & Account</th>
                <th className="p-4 font-bold">Reference</th>
                <th className="p-4 text-center font-bold">Reconciliation</th>
                <th className="p-4 text-center font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-slate-800">
              {filteredDeposits.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-slate-500 font-sans">
                    No deposit records found matching the active filters. Click &quot;Record New Deposit&quot; to add a transaction.
                  </td>
                </tr>
              ) : (
                filteredDeposits.map((dep, idx) => {
                  const isRev = dep.isReversed;
                  const dateStr = dep.date ? new Date(dep.date).toISOString().slice(0, 10) : '-';

                  return (
                    <tr
                      key={dep.id}
                      className={`${
                        isRev ? 'opacity-60 bg-rose-50/40' : idx % 2 === 0 ? 'bg-white' : 'bg-[#F2F9F5]'
                      } hover:bg-emerald-50/70 transition-colors`}
                    >
                      {/* Date */}
                      <td className="p-4 whitespace-nowrap text-slate-800 font-mono font-semibold">
                        {dateStr}
                        <span className="block text-[10px] text-slate-500 font-sans font-medium">{dep.customId}</span>
                      </td>

                      {/* Name / Depositor */}
                      <td className="p-4 font-sans font-semibold text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-[#0A5C36] shrink-0" />
                          <span>{dep.depositorName}</span>
                          {dep.member && (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-50 border border-emerald-200 text-[9px] text-[#0A5C36] font-mono font-bold">
                              Member
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Transaction Type */}
                      <td className="p-4 font-sans whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            dep.transactionType === 'Share Capital'
                              ? 'bg-purple-50 text-purple-700 border-purple-200'
                              : dep.transactionType === 'Loan Repayment'
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : dep.transactionType === 'Land Payment'
                              ? 'bg-teal-50 text-teal-700 border-teal-200'
                              : dep.transactionType === 'Member Deposit'
                              ? 'bg-emerald-50 text-[#0A5C36] border-emerald-200'
                              : dep.transactionType === 'Additional Contribution'
                              ? 'bg-cyan-50 text-cyan-800 border-cyan-200'
                              : dep.transactionType === 'Investment Income'
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {dep.transactionType === 'Other' && dep.customTransactionType
                            ? dep.customTransactionType
                            : dep.transactionType}
                        </span>
                      </td>

                      {/* Reason / Allocation */}
                      <td className="p-4 font-sans max-w-xs truncate text-slate-800 font-normal" title={dep.reason}>
                        <span>{dep.reason}</span>
                        {dep.allocationType && dep.allocationType !== 'None' && (
                          <span className="block text-[10px] text-[#0A5C36] font-mono font-medium mt-0.5">
                            ↳ Linked {dep.allocationType}: {dep.allocationRef || '-'}
                          </span>
                        )}
                      </td>

                      {/* Amount Deposited (KES) */}
                      <td className="p-4 text-right whitespace-nowrap">
                        <span
                          className={`font-black text-sm font-mono ${
                            isRev ? 'line-through text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {Number(dep.amount).toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                      </td>

                      {/* Payment Method & Receiving Account */}
                      <td className="p-4 font-sans whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{dep.paymentMethod}</div>
                        <div className="text-[10px] text-slate-500 font-medium truncate max-w-[180px]" title={dep.receivingAccount}>
                          {dep.receivingAccount.split('•')[0]}
                        </div>
                      </td>

                      {/* Reference */}
                      <td className="p-4 whitespace-nowrap text-slate-900 font-mono font-bold">
                        {dep.reference ? dep.reference : <span className="text-slate-400 font-normal">-</span>}
                      </td>

                      {/* Reconciliation Status */}
                      <td className="p-4 text-center whitespace-nowrap font-sans">
                        {isRev ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1 justify-center">
                            <ShieldAlert className="w-3 h-3" /> REVERSED
                          </span>
                        ) : dep.reconciliationStatus === 'Reconciled' ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-[#0A5C36] border border-emerald-200 flex items-center gap-1 justify-center">
                            <Check className="w-3 h-3" /> Reconciled
                          </span>
                        ) : dep.reconciliationStatus === 'Discrepancy' ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 flex items-center gap-1 justify-center">
                            <AlertTriangle className="w-3 h-3" /> Discrepancy
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300 flex items-center gap-1 justify-center">
                            <Clock className="w-3 h-3 text-slate-500" /> Unreconciled
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="p-4 text-center whitespace-nowrap font-sans">
                        <ActionsDropdown
                          items={[
                            {
                              id: 'view',
                              label: 'View',
                              icon: <Eye className="w-4 h-4 text-slate-700" />,
                              onClick: () => {
                                setViewingDeposit(dep);
                                setIsDetailsModalOpen(true);
                              }
                            },
                            {
                              id: 'reconcile',
                              label: 'Reconcile',
                              icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
                              hidden: !canEdit || isRev,
                              onClick: () => handleOpenReconcileModal(dep)
                            },
                            {
                              id: 'edit',
                              label: 'Edit',
                              icon: <Edit3 className="w-4 h-4 text-slate-700" />,
                              hidden: !canEdit || isRev,
                              onClick: () => handleOpenEditModal(dep)
                            },
                            {
                              id: 'reverse',
                              label: 'Reverse',
                              icon: <RotateCcw className="w-4 h-4 text-rose-600" />,
                              danger: true,
                              hidden: !canEdit || isRev,
                              onClick: () => handleOpenReverseModal(dep)
                            }
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {filteredDeposits.length > 0 && (
              <tfoot className="bg-[#121B2F] font-bold text-white border-t border-[#1E293B]">
                <tr>
                  <td colSpan={4} className="p-4 font-sans text-right uppercase text-[10px] text-slate-400">
                    Total Active Filtered Deposits ({metrics.activeCount} transactions):
                  </td>
                  <td className="p-4 text-right font-mono text-emerald-400 text-sm">
                    {selectedCurrency} {metrics.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td colSpan={4} className="p-4 text-center text-[10px] text-slate-400 font-sans">
                    Anti-double-counting reconciled • {metrics.reconciledCount} Reconciled / {metrics.unreconciledCount} Pending
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      </>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* 4. MODAL: RECORD / EDIT DEPOSIT ENTRY */}
      {/* --------------------------------------------------------------------- */}
      {isEntryModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-5 text-slate-900">
            <div className="flex justify-between items-center pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-[#0A5C36]">
                  <Wallet className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {editingDeposit ? `Edit Deposit [${editingDeposit.customId}]` : 'Record New Deposit Entry'}
                  </h3>
                  <p className="text-xs text-slate-500">Official company inflow recording and automatic ledger assignment</p>
                </div>
              </div>
              <button
                onClick={() => setIsEntryModalOpen(false)}
                className="p-1.5 rounded-lg bg-slate-100 text-slate-400 hover:text-slate-600 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitDeposit} className="space-y-4">
              {/* Row 1: Depositor Name & Date */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Depositor Name / Organisation <span className="text-rose-500">*</span>
                  </label>
                  <MemberAutocomplete
                    value={formData.depositorName}
                    members={members}
                    onChange={(fullName, mem) => {
                      setFormData({
                        ...formData,
                        depositorName: fullName,
                        memberId: mem ? String(mem.id) : formData.memberId,
                      });
                    }}
                    placeholder="Type name or search member..."
                    className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Deposit Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-mono font-medium focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Highlighted Mandatory AMOUNT DEPOSITED (KES) */}
              <div className="bg-emerald-50/70 p-4 rounded-2xl border-2 border-emerald-500/40 shadow-sm space-y-1.5">
                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1">
                  <label className="text-xs font-black uppercase tracking-wider text-emerald-950 flex items-center gap-1.5">
                    <Coins className="w-4 h-4 text-[#0A5C36]" /> AMOUNT DEPOSITED (KES) <span className="text-rose-600 font-bold">* MANDATORY</span>
                  </label>
                  <span className="text-[10px] text-emerald-800 font-mono font-medium">Whole numbers & decimals accepted</span>
                </div>
                <div className="relative">
                  <span className="absolute left-3.5 top-2.5 text-sm font-bold font-mono text-[#0A5C36] select-none">KES</span>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    placeholder="0.00"
                    value={formData.amount}
                    onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                    className="w-full bg-white border border-emerald-300 rounded-xl pl-14 pr-4 py-2.5 text-base text-slate-900 font-mono font-black tracking-tight focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 shadow-sm"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Must be greater than zero. Persistently recorded to PostgreSQL database and feeds all deposit calculations.
                </p>
              </div>

              {/* Row 2: Transaction Type & Payment Method */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Transaction Type <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formData.transactionType}
                    onChange={(e) => setFormData({ ...formData, transactionType: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer"
                  >
                    {TRANSACTION_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Payment Method <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formData.paymentMethod}
                    onChange={(e) => setFormData({ ...formData, paymentMethod: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer"
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm} value={pm}>{pm}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Optional Custom Type if 'Other' */}
              {formData.transactionType === 'Other' && (
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Custom Transaction Classification
                  </label>
                  <input
                    type="text"
                    placeholder="Specify classification (e.g. Grant, Equipment Sale, Refund)..."
                    value={formData.customTransactionType}
                    onChange={(e) => setFormData({ ...formData, customTransactionType: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500"
                  />
                </div>
              )}

              {/* Row 3: Receiving Account */}
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Receiving Company Account <span className="text-rose-500">*</span>
                </label>
                <select
                  value={formData.receivingAccount}
                  onChange={(e) => setFormData({ ...formData, receivingAccount: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer"
                >
                  {RECEIVING_ACCOUNTS.map((acc) => (
                    <option key={acc} value={acc}>{acc}</option>
                  ))}
                </select>
              </div>

              {/* Row 4: External Reference & Duplicate Warning */}
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Reference Number (M-Pesa / Bank Ref / Receipt Slip)
                </label>
                <input
                  type="text"
                  placeholder="e.g. QK89123456 or EQ-TXN-9981"
                  value={formData.reference}
                  onChange={(e) => setFormData({ ...formData, reference: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-mono uppercase font-bold focus:outline-none focus:border-emerald-500"
                />
                {duplicateWarning && (
                  <div className="mt-1.5 p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs flex items-start gap-1.5 font-sans">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                    <span>{duplicateWarning}</span>
                  </div>
                )}
              </div>

              {/* Row 5: Reason / Description */}
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Reason / Description <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  rows={2}
                  placeholder="Explain the purpose of this deposit..."
                  value={formData.reason}
                  onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Row 6: Financial Allocation (Anti-Double Counting Controls) */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#0A5C36]">
                  <ShieldAlert className="w-3.5 h-3.5" /> Financial Integration & Allocation (Optional)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-600 font-medium block mb-1">Allocate To Module:</label>
                    <select
                      value={formData.allocationType}
                      onChange={(e) => setFormData({ ...formData, allocationType: e.target.value, allocationRef: '' })}
                      className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                    >
                      <option value="None">None (Unallocated Inflow)</option>
                      <option value="Contribution">Monthly Contribution</option>
                      <option value="Loan">Loan Repayment</option>
                      <option value="Project">Project Funding</option>
                      <option value="Investment">Investment Return</option>
                      <option value="Land">Land Purchase (Mawega)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] text-slate-600 font-medium block mb-1">Target Identifier / Reference:</label>
                    {formData.allocationType === 'Loan' ? (
                      <select
                        value={formData.allocationRef}
                        onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                        className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Select Active Loan --</option>
                        {loans.filter((l) => l.status === 'Active').map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.id} - {l.borrower} (Bal: KES {l.balance.toLocaleString()})
                          </option>
                        ))}
                      </select>
                    ) : formData.allocationType === 'Contribution' ? (
                      <select
                        value={formData.allocationRef}
                        onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                        className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Select Month / Cycle --</option>
                        {ALL_MONTHS.map((m) => (
                          <option key={m} value={`${m} 2026`}>{m} 2026</option>
                        ))}
                      </select>
                    ) : formData.allocationType === 'Project' ? (
                      <select
                        value={formData.allocationRef}
                        onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                        className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Select Project --</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.name}>{p.name} ({p.id})</option>
                        ))}
                      </select>
                    ) : formData.allocationType === 'Investment' ? (
                      <select
                        value={formData.allocationRef}
                        onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                        className="w-full bg-white border border-slate-200 text-slate-800 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Select Investment Asset --</option>
                        {investments.map((inv) => (
                          <option key={inv.id} value={inv.asset}>{inv.asset} ({inv.type})</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        placeholder="Optional parcel or note..."
                        value={formData.allocationRef}
                        onChange={(e) => setFormData({ ...formData, allocationRef: e.target.value })}
                        className="w-full bg-white border border-slate-200 text-slate-900 rounded-lg px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-emerald-500"
                      />
                    )}
                  </div>
                </div>
                <p className="text-[10px] text-slate-500">
                  Note: Allocating this deposit directly updates the linked loan or project ledger safely without creating duplicate records.
                </p>
              </div>

              {/* Row 7: Attachment Name / Reference */}
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Attachment Reference (Bank Slip / M-Pesa Confirmation Screenshot)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="e.g. MPesa_Confirmation_QK89123456.png or Bank_Slip_Scan.pdf"
                    value={formData.attachmentName}
                    onChange={(e) => setFormData({ ...formData, attachmentName: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Submit Buttons */}
              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsEntryModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !!duplicateWarning}
                  className="px-5 py-2 bg-[#0A5C36] hover:bg-[#047857] disabled:opacity-50 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
                >
                  <Check className="w-4 h-4" /> {isSubmitting ? 'Saving...' : editingDeposit ? 'Update Deposit' : 'Confirm & Save Deposit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* 5. MODAL: VIEW COMPLETE DEPOSIT DETAILS */}
      {/* --------------------------------------------------------------------- */}
      {isDetailsModalOpen && viewingDeposit && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 text-slate-900">
            <div className="flex justify-between items-center pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Landmark className="w-5 h-5 text-[#0A5C36]" />
                <h3 className="font-bold text-slate-900 text-base">Deposit Transaction Details</h3>
              </div>
              <button
                onClick={() => setIsDetailsModalOpen(false)}
                className="p-1 rounded bg-slate-100 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Internal Transaction ID:</span>
                <span className="font-mono font-bold text-[#0A5C36]">{viewingDeposit.customId}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Date Received:</span>
                <span className="font-mono font-semibold text-slate-800">{new Date(viewingDeposit.date).toISOString().slice(0, 10)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Depositor Name:</span>
                <span className="font-bold text-slate-900">{viewingDeposit.depositorName}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Amount Received:</span>
                <span className="font-mono font-black text-slate-900 text-sm">
                  KES {Number(viewingDeposit.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Classification:</span>
                <span className="font-semibold text-slate-800">{viewingDeposit.transactionType}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Receiving Account:</span>
                <span className="text-slate-800 font-medium">{viewingDeposit.receivingAccount}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Payment Method:</span>
                <span className="font-semibold text-slate-900">{viewingDeposit.paymentMethod}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">External Reference:</span>
                <span className="font-mono text-slate-900 font-bold">{viewingDeposit.reference || '-'}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Allocation:</span>
                <span className="text-slate-800">{viewingDeposit.allocationType !== 'None' ? `${viewingDeposit.allocationType}: ${viewingDeposit.allocationRef || '-'}` : 'Unallocated'}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Reconciliation Status:</span>
                <span className="font-bold">
                  {viewingDeposit.isReversed ? 'REVERSED' : viewingDeposit.reconciliationStatus}
                </span>
              </div>
              {viewingDeposit.reconciliationNotes && (
                <div className="py-1.5 border-b border-slate-100">
                  <span className="text-slate-500 block mb-0.5">Reconciliation Notes:</span>
                  <span className="text-slate-800 italic">{viewingDeposit.reconciliationNotes}</span>
                </div>
              )}
              {viewingDeposit.attachmentName && (
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Attachment:</span>
                  <span className="text-[#0A5C36] flex items-center gap-1 font-mono font-medium">
                    <Paperclip className="w-3 h-3" /> {viewingDeposit.attachmentName}
                  </span>
                </div>
              )}
              {viewingDeposit.isReversed && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 space-y-1">
                  <div className="font-bold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> Transaction Reversed
                  </div>
                  <div>Reason: {viewingDeposit.reversalReason || 'Administrative Reversal'}</div>
                  <div className="text-[10px] text-rose-500">Reversed by: {viewingDeposit.reversedBy || 'Admin'}</div>
                </div>
              )}
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setIsDetailsModalOpen(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* 6. MODAL: RECONCILE AGAINST BANK / M-PESA */}
      {/* --------------------------------------------------------------------- */}
      {isReconcileModalOpen && reconcilingDeposit && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-slate-900">
            <div className="flex justify-between items-center pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-[#0A5C36]" />
                <h3 className="font-bold text-slate-900 text-base">Account Reconciliation</h3>
              </div>
              <button
                onClick={() => setIsReconcileModalOpen(false)}
                className="p-1 rounded bg-slate-100 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1 text-slate-700">
              <div><span className="text-slate-500">ID:</span> <span className="font-mono font-bold text-[#0A5C36]">{reconcilingDeposit.customId}</span></div>
              <div><span className="text-slate-500">Depositor:</span> <span className="font-bold text-slate-900">{reconcilingDeposit.depositorName}</span></div>
              <div><span className="text-slate-500">Amount:</span> <span className="font-mono font-black text-slate-900">KES {reconcilingDeposit.amount.toLocaleString()}</span></div>
              <div><span className="text-slate-500">Account:</span> <span className="text-slate-800 font-medium">{reconcilingDeposit.receivingAccount}</span></div>
              <div><span className="text-slate-500">Reference:</span> <span className="font-mono font-bold text-slate-900">{reconcilingDeposit.reference || '-'}</span></div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">Reconciliation Outcome</label>
                <select
                  value={reconcileStatusInput}
                  onChange={(e) => setReconcileStatusInput(e.target.value as any)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500 cursor-pointer"
                >
                  <option value="Reconciled">Reconciled (Matched to Bank / M-Pesa Statement)</option>
                  <option value="Discrepancy">Discrepancy (Amount or Reference mismatch)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">Reconciliation Notes / Statement Reference</label>
                <textarea
                  rows={2}
                  placeholder="e.g. Confirmed on Equity Bank Statement Page 4, line 12..."
                  value={reconcileNotesInput}
                  onChange={(e) => setReconcileNotesInput(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setIsReconcileModalOpen(false)}
                className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleSubmitReconcile}
                className="px-4 py-1.5 bg-[#0A5C36] hover:bg-[#047857] text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
              >
                <Check className="w-3.5 h-3.5" /> {isSubmitting ? 'Saving...' : 'Confirm Reconciliation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* 7. MODAL: REVERSE DEPOSIT */}
      {/* --------------------------------------------------------------------- */}
      {isReverseModalOpen && reversingDeposit && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-rose-200 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-slate-900">
            <div className="flex justify-between items-center pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2 text-rose-600">
                <RotateCcw className="w-5 h-5" />
                <h3 className="font-bold text-slate-900 text-base">Reverse Financial Deposit</h3>
              </div>
              <button
                onClick={() => setIsReverseModalOpen(false)}
                className="p-1 rounded bg-slate-100 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs space-y-1 text-slate-800">
              <div><span className="text-slate-500">ID:</span> <span className="font-mono font-bold text-[#0A5C36]">{reversingDeposit.customId}</span></div>
              <div><span className="text-slate-500">Depositor:</span> <span className="font-bold text-slate-900">{reversingDeposit.depositorName}</span></div>
              <div><span className="text-slate-500">Amount:</span> <span className="font-mono font-black text-rose-600">KES {reversingDeposit.amount.toLocaleString()}</span></div>
              <div><span className="text-slate-500">Account:</span> <span className="font-medium text-slate-800">{reversingDeposit.receivingAccount}</span></div>
            </div>

            <div className="text-xs text-amber-900 bg-amber-50 p-3 rounded-xl border border-amber-200">
              <span className="font-bold text-amber-950 block mb-1">Financial Impact Notice:</span>
              Reversing this deposit removes its amount from active company balances, reverts any linked loan repayments, and flags the record as REVERSED. The historical record is preserved in the audit log for governance compliance.
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Reason for Reversal <span className="text-rose-500">*</span>
              </label>
              <textarea
                required
                rows={2}
                placeholder="State why this deposit is being reversed (e.g. Duplicate entry, bounced transfer, entered to wrong account)..."
                value={reversalReasonInput}
                onChange={(e) => setReversalReasonInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setIsReverseModalOpen(false)}
                className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmitting || !reversalReasonInput.trim()}
                onClick={handleSubmitReverse}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
              >
                <RotateCcw className="w-3.5 h-3.5" /> {isSubmitting ? 'Reversing...' : 'Execute Reversal'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
