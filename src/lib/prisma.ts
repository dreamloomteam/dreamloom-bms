import { PrismaClient } from '@prisma/client';
import { initialContributions } from './initialData';
import { normalizeMonthYear } from './dateUtils';
import { OFFICIAL_LOAN_PORTFOLIO } from './officialLoanPortfolio';
import { toUTCMidnight } from './loanCalculator';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  schemaEnsured: boolean | undefined;
};

const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

/**
 * Idempotently ensures the PostgreSQL schema has all columns and tables required
 * for the upgraded Loan Portfolio and Contributions modules, and repairs any legacy
 * Contribution rows missing memberId, month, or year without deleting existing data.
 */
export async function ensureDatabaseSchema(): Promise<void> {
  if (globalForPrisma.schemaEnsured) return;
  try {
    // 1. Extend Contribution table idempotently
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "Contribution"
        ADD COLUMN IF NOT EXISTS "month" TEXT,
        ADD COLUMN IF NOT EXISTS "year" INTEGER,
        ADD COLUMN IF NOT EXISTS "expectedAmount" DOUBLE PRECISION NOT NULL DEFAULT 6000.0,
        ADD COLUMN IF NOT EXISTS "creditBalance" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
        ADD COLUMN IF NOT EXISTS "paymentDate" TEXT,
        ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT DEFAULT 'M-Pesa',
        ADD COLUMN IF NOT EXISTS "mpesaRef" TEXT,
        ADD COLUMN IF NOT EXISTS "bankRef" TEXT,
        ADD COLUMN IF NOT EXISTS "paymentReference" TEXT,
        ADD COLUMN IF NOT EXISTS "status" TEXT DEFAULT 'Unpaid';
    `);

    // 2. Create ContributionPayment table idempotently
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ContributionPayment" (
        "id" SERIAL NOT NULL,
        "contributionId" INTEGER NOT NULL,
        "memberId" INTEGER,
        "amount" DOUBLE PRECISION NOT NULL,
        "paymentDate" TEXT NOT NULL,
        "paymentMethod" TEXT NOT NULL DEFAULT 'M-Pesa',
        "mpesaRef" TEXT,
        "bankRef" TEXT,
        "reference" TEXT,
        "remarks" TEXT,
        "recordedBy" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "ContributionPayment_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "ContributionPayment_contributionId_fkey" FOREIGN KEY ("contributionId") REFERENCES "Contribution"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "ContributionPayment_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE SET NULL ON UPDATE CASCADE
      );
    `);

    // 3. Extend Loan table idempotently
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "Loan"
        ADD COLUMN IF NOT EXISTS "principalPaid" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
        ADD COLUMN IF NOT EXISTS "interestPaid" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
        ADD COLUMN IF NOT EXISTS "interestRate" DOUBLE PRECISION NOT NULL DEFAULT 10.0,
        ADD COLUMN IF NOT EXISTS "interestMethod" TEXT NOT NULL DEFAULT 'Simple',
        ADD COLUMN IF NOT EXISTS "compoundingFrequency" TEXT NOT NULL DEFAULT 'Monthly',
        ADD COLUMN IF NOT EXISTS "durationMonths" INTEGER NOT NULL DEFAULT 6,
        ADD COLUMN IF NOT EXISTS "repaymentTerms" TEXT DEFAULT 'Monthly Anniversary',
        ADD COLUMN IF NOT EXISTS "allocationPolicy" TEXT NOT NULL DEFAULT 'Interest First',
        ADD COLUMN IF NOT EXISTS "purpose" TEXT DEFAULT 'Personal / Business Development',
        ADD COLUMN IF NOT EXISTS "approvalRef" TEXT,
        ADD COLUMN IF NOT EXISTS "remarks" TEXT,
        ADD COLUMN IF NOT EXISTS "completedPeriods" INTEGER;
    `);

    // 4. Create LoanRepayment table idempotently
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "LoanRepayment" (
        "id" SERIAL NOT NULL,
        "loanId" TEXT NOT NULL,
        "memberId" INTEGER,
        "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "paymentDateStr" TEXT NOT NULL,
        "amount" DOUBLE PRECISION NOT NULL,
        "interestAllocated" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
        "principalAllocated" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
        "paymentMethod" TEXT NOT NULL DEFAULT 'M-Pesa',
        "mpesaRef" TEXT,
        "bankRef" TEXT,
        "reference" TEXT,
        "remarks" TEXT,
        "recordedBy" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "LoanRepayment_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "LoanRepayment_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "Loan"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "LoanRepayment_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE SET NULL ON UPDATE CASCADE
      );
    `);

    // 4b. Create PageAppearance table idempotently for persistent per-page customisation
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "PageAppearance" (
        "id" SERIAL NOT NULL,
        "userId" TEXT NOT NULL,
        "pageKey" TEXT NOT NULL,
        "settings" JSONB NOT NULL,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "PageAppearance_pkey" PRIMARY KEY ("id")
      )
    `);
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "PageAppearance_user_page_idx" ON "PageAppearance" ("userId", "pageKey")
    `);

    // 4c. Create Asset & Inventory tables and columns idempotently
    try {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "Asset" (
          "id" TEXT NOT NULL,
          "name" TEXT NOT NULL,
          "category" TEXT NOT NULL,
          "valuation" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "cost" DOUBLE PRECISION DEFAULT 0.0,
          "location" TEXT NOT NULL DEFAULT 'Nairobi',
          "custodian" TEXT DEFAULT 'Dreamloom Trustees',
          "status" TEXT NOT NULL DEFAULT 'Active',
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "Asset_pkey" PRIMARY KEY ("id")
        )
      `);
    } catch (e) { console.warn('Asset table create notice:', e); }

    try {
      await prisma.$executeRawUnsafe(`ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "cost" DOUBLE PRECISION DEFAULT 0.0`);
    } catch (e) { console.warn('Asset cost column notice:', e); }

    try {
      await prisma.$executeRawUnsafe(`ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "custodian" TEXT DEFAULT 'Dreamloom Trustees'`);
    } catch (e) { console.warn('Asset custodian column notice:', e); }

    try {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "Inventory" (
          "id" TEXT NOT NULL,
          "sku" TEXT NOT NULL,
          "name" TEXT NOT NULL,
          "category" TEXT NOT NULL,
          "location" TEXT NOT NULL DEFAULT 'Executive Safe',
          "quantity" INTEGER NOT NULL DEFAULT 0,
          "reorderLevel" INTEGER NOT NULL DEFAULT 0,
          "unitValue" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "totalValue" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "status" TEXT NOT NULL DEFAULT 'In Stock',
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "Inventory_pkey" PRIMARY KEY ("id")
        )
      `);
    } catch (e) { console.warn('Inventory table create notice:', e); }

    try {
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "Inventory_sku_key" ON "Inventory"("sku")`);
    } catch (e) { console.warn('Inventory sku index notice:', e); }

    // 4d. Create ThePlanImage table idempotently for permanent Vercel Blob and Plan page images
    try {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "ThePlanImage" (
          "id" TEXT NOT NULL,
          "projectId" TEXT NOT NULL,
          "title" TEXT NOT NULL,
          "caption" TEXT NOT NULL DEFAULT '',
          "tag" TEXT DEFAULT '',
          "src" TEXT NOT NULL,
          "isCover" BOOLEAN NOT NULL DEFAULT false,
          "sortOrder" INTEGER NOT NULL DEFAULT 0,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "ThePlanImage_pkey" PRIMARY KEY ("id")
        )
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "ThePlanImage_projectId_idx" ON "ThePlanImage"("projectId")
      `);
    } catch (e) { console.warn('ThePlanImage table create notice:', e); }

    // Seed default assets if empty
    try {
      const assetCount = await prisma.asset.count();
      if (assetCount === 0) {
        await prisma.asset.createMany({
          data: [
            {
              id: 'AST-001',
              name: "Ting'ang'a Prime Commercial Land (Parcel A)",
              category: 'Real Estate',
              cost: 6000000,
              valuation: 7500000,
              location: 'KIAMBU/TINGANGA/4892',
              custodian: 'Dreamloom Trustees',
              status: 'Titled & Secured'
            },
            {
              id: 'AST-002',
              name: 'Juja Highridge Residential Land Plot',
              category: 'Real Estate',
              cost: 3200000,
              valuation: 3700000,
              location: 'JUJA/BLOCK-2/1034',
              custodian: 'Simon Memia / David Wainaina',
              status: 'Active Holding'
            },
            {
              id: 'AST-003',
              name: 'High-Precision Optical Survey Equipment Kit',
              category: 'Operational Equipment',
              cost: 850000,
              valuation: 850000,
              location: 'Nairobi Central Office',
              custodian: 'Elijah Waitara Gichari',
              status: 'Operational'
            },
            {
              id: 'AST-004',
              name: 'Corporate Registry Servers & Secured Workstations',
              category: 'IT & Infrastructure',
              cost: 800000,
              valuation: 800000,
              location: 'Primary Cloud & Secure Node',
              custodian: 'Simon Memia Wanjiru',
              status: 'Active'
            }
          ]
        });
      }
    } catch (e) {
      console.warn('Notice seeding default assets:', e);
    }

    // Seed default inventory if empty
    try {
      const invCount = await prisma.inventory.count();
      if (invCount === 0) {
        await prisma.inventory.createMany({
          data: [
            {
              id: 'INV-001',
              sku: 'INV-DOC-001',
              name: 'Embossed Corporate Share Certificates (2026 Batch)',
              category: 'Corporate Materials',
              location: 'Executive Safe',
              quantity: 150,
              reorderLevel: 25,
              unitValue: 1200,
              totalValue: 180000,
              status: 'In Stock'
            },
            {
              id: 'INV-002',
              sku: 'INV-STA-002',
              name: 'Official Company Seal & Foil Stamps',
              category: 'Office Equipment',
              location: 'Secretariat Desk',
              quantity: 4,
              reorderLevel: 1,
              unitValue: 25000,
              totalValue: 100000,
              status: 'Good Condition'
            },
            {
              id: 'INV-003',
              sku: 'INV-SEC-003',
              name: 'Hardware 2FA Security Tokens (YubiKeys)',
              category: 'Security Hardware',
              location: 'Admin Dispatch',
              quantity: 7,
              reorderLevel: 2,
              unitValue: 8500,
              totalValue: 59500,
              status: 'Allocated'
            }
          ]
        });
      }
    } catch (e) {
      console.warn('Notice seeding default inventory:', e);
    }

    // 4e. Idempotent Emergency & Welfare Fund Schema Setup
    try {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "EmergencyFundSettings" (
          "id" SERIAL NOT NULL,
          "fundName" TEXT NOT NULL DEFAULT 'Dreamloom Members'' Emergency and Welfare Fund',
          "monthlyAllocation" DOUBLE PRECISION NOT NULL DEFAULT 1000.0,
          "interestRate" DOUBLE PRECISION NOT NULL DEFAULT 10.0,
          "repaymentPeriodMonths" INTEGER NOT NULL DEFAULT 1,
          "calculationMethod" TEXT NOT NULL DEFAULT 'Simple',
          "updatedBy" TEXT,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "EmergencyFundSettings_pkey" PRIMARY KEY ("id")
        );
      `);

      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "EmergencyFundAllocation" (
          "id" SERIAL NOT NULL,
          "memberId" INTEGER NOT NULL,
          "month" TEXT NOT NULL,
          "year" INTEGER NOT NULL,
          "monthYear" TEXT NOT NULL,
          "amount" DOUBLE PRECISION NOT NULL DEFAULT 1000.0,
          "sourceContribution" TEXT NOT NULL DEFAULT 'Internal Allocation (from Monthly KSh 6,000 Contribution)',
          "status" TEXT NOT NULL DEFAULT 'Allocated',
          "notes" TEXT,
          "recordedBy" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "EmergencyFundAllocation_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "EmergencyFundAllocation_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE
        );
      `);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "EmergencyFundAllocation_member_month_year_key" ON "EmergencyFundAllocation"("memberId", "month", "year");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyFundAllocation_month_year_idx" ON "EmergencyFundAllocation"("month", "year");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyFundAllocation_memberId_idx" ON "EmergencyFundAllocation"("memberId");`);

      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "EmergencyLoanApplication" (
          "id" TEXT NOT NULL,
          "memberId" INTEGER NOT NULL,
          "applicationDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "amountRequested" DOUBLE PRECISION NOT NULL,
          "reason" TEXT NOT NULL,
          "supportingDocs" TEXT,
          "proposedRepaymentDate" TIMESTAMP(3) NOT NULL,
          "status" TEXT NOT NULL DEFAULT 'Pending',
          "currentOutstandingBalance" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "applicantNotes" TEXT,
          "reviewNotes" TEXT,
          "reviewedBy" TEXT,
          "reviewedAt" TIMESTAMP(3),
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "EmergencyLoanApplication_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "EmergencyLoanApplication_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE
        );
      `);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyLoanApplication_memberId_idx" ON "EmergencyLoanApplication"("memberId");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyLoanApplication_status_idx" ON "EmergencyLoanApplication"("status");`);

      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "EmergencyLoanApproval" (
          "id" SERIAL NOT NULL,
          "applicationId" TEXT NOT NULL,
          "approverMemberId" INTEGER,
          "approverName" TEXT NOT NULL,
          "approverRole" TEXT NOT NULL,
          "resolutionReference" TEXT NOT NULL,
          "legalDisclosure" TEXT NOT NULL,
          "decision" TEXT NOT NULL DEFAULT 'Approved',
          "decisionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "conditions" TEXT,
          "signatureRef" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "EmergencyLoanApproval_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "EmergencyLoanApproval_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "EmergencyLoanApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );
      `);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyLoanApproval_applicationId_idx" ON "EmergencyLoanApproval"("applicationId");`);

      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "EmergencyLoan" (
          "id" TEXT NOT NULL,
          "applicationId" TEXT,
          "memberId" INTEGER NOT NULL,
          "disbursementDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "principal" DOUBLE PRECISION NOT NULL,
          "interestRate" DOUBLE PRECISION NOT NULL DEFAULT 10.0,
          "durationMonths" INTEGER NOT NULL DEFAULT 1,
          "interestAmount" DOUBLE PRECISION NOT NULL,
          "totalPayable" DOUBLE PRECISION NOT NULL,
          "principalPaid" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "interestPaid" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "totalPaid" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "principalBalance" DOUBLE PRECISION NOT NULL,
          "interestBalance" DOUBLE PRECISION NOT NULL,
          "totalBalance" DOUBLE PRECISION NOT NULL,
          "dueDate" TIMESTAMP(3) NOT NULL,
          "paymentMethod" TEXT NOT NULL DEFAULT 'M-Pesa',
          "paymentReference" TEXT NOT NULL,
          "approvalReference" TEXT NOT NULL,
          "status" TEXT NOT NULL DEFAULT 'Active',
          "disbursedBy" TEXT NOT NULL,
          "clearedDate" TIMESTAMP(3),
          "remarks" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "EmergencyLoan_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "EmergencyLoan_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "EmergencyLoanApplication"("id") ON DELETE SET NULL ON UPDATE CASCADE,
          CONSTRAINT "EmergencyLoan_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE
        );
      `);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "EmergencyLoan_applicationId_key" ON "EmergencyLoan"("applicationId");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyLoan_memberId_idx" ON "EmergencyLoan"("memberId");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyLoan_status_idx" ON "EmergencyLoan"("status");`);

      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "EmergencyLoanRepayment" (
          "id" SERIAL NOT NULL,
          "loanId" TEXT NOT NULL,
          "memberId" INTEGER NOT NULL,
          "repaymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "amount" DOUBLE PRECISION NOT NULL,
          "principalPaid" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "interestPaid" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "paymentMethod" TEXT NOT NULL DEFAULT 'M-Pesa',
          "reference" TEXT NOT NULL,
          "remarks" TEXT,
          "recordedBy" TEXT NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "EmergencyLoanRepayment_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "EmergencyLoanRepayment_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "EmergencyLoan"("id") ON DELETE CASCADE ON UPDATE CASCADE,
          CONSTRAINT "EmergencyLoanRepayment_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE
        );
      `);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyLoanRepayment_loanId_idx" ON "EmergencyLoanRepayment"("loanId");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyLoanRepayment_memberId_idx" ON "EmergencyLoanRepayment"("memberId");`);

      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "EmergencyFundTransaction" (
          "id" TEXT NOT NULL,
          "transactionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "type" TEXT NOT NULL,
          "category" TEXT NOT NULL,
          "amount" DOUBLE PRECISION NOT NULL,
          "memberId" INTEGER,
          "memberName" TEXT,
          "referenceId" TEXT,
          "paymentMethod" TEXT,
          "paymentReference" TEXT,
          "description" TEXT NOT NULL,
          "performedBy" TEXT NOT NULL,
          "isReversed" BOOLEAN NOT NULL DEFAULT false,
          "reversedAt" TIMESTAMP(3),
          "reversalReason" TEXT,
          "reversalTransactionId" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "EmergencyFundTransaction_pkey" PRIMARY KEY ("id")
        );
      `);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyFundTransaction_type_idx" ON "EmergencyFundTransaction"("type");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyFundTransaction_memberId_idx" ON "EmergencyFundTransaction"("memberId");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "EmergencyFundTransaction_transactionDate_idx" ON "EmergencyFundTransaction"("transactionDate");`);

      // Seed initial default settings if empty
      const settingsCount = await prisma.emergencyFundSettings.count();
      if (settingsCount === 0) {
        await prisma.emergencyFundSettings.create({
          data: {
            fundName: "Dreamloom Members' Emergency and Welfare Fund",
            monthlyAllocation: 1000.0,
            interestRate: 10.0,
            repaymentPeriodMonths: 1,
            calculationMethod: 'Simple',
            updatedBy: 'System / Simon Memia Wanjiru'
          }
        });
      }

      // Seed initial allocations for registered members for 2026 months if empty
      const allocCount = await prisma.emergencyFundAllocation.count();
      if (allocCount === 0) {
        const allMembers = await prisma.member.findMany({ orderBy: { id: 'asc' } });
        if (allMembers.length > 0) {
          const sampleMonths = [
            { month: 'January', year: 2026, monthYear: 'Jan 2026' },
            { month: 'February', year: 2026, monthYear: 'Feb 2026' }
          ];
          for (const sm of sampleMonths) {
            for (const m of allMembers) {
              await prisma.emergencyFundAllocation.upsert({
                where: {
                  memberId_month_year: {
                    memberId: m.id,
                    month: sm.month,
                    year: sm.year
                  }
                },
                update: {},
                create: {
                  memberId: m.id,
                  month: sm.month,
                  year: sm.year,
                  monthYear: sm.monthYear,
                  amount: 1000.0,
                  sourceContribution: 'Internal Allocation (from Monthly KSh 6,000 Contribution)',
                  status: 'Allocated',
                  notes: `Scheduled monthly internal allocation for ${m.fullName}`,
                  recordedBy: 'System / Treasurer'
                }
              });

              // Also record in EmergencyFundTransaction ledger
              const txnId = `TXN-ALC-${sm.year}${sm.month.substring(0, 3).toUpperCase()}-M00${m.id}`;
              await prisma.emergencyFundTransaction.upsert({
                where: { id: txnId },
                update: {},
                create: {
                  id: txnId,
                  transactionDate: new Date(sm.year, sm.month === 'January' ? 0 : 1, 1),
                  type: 'ALLOCATION',
                  category: 'Fund Capital',
                  amount: 1000.0,
                  memberId: m.id,
                  memberName: m.fullName,
                  referenceId: `${sm.monthYear}-M00${m.id}`,
                  paymentMethod: 'Internal Allocation',
                  paymentReference: `ALC-${sm.monthYear}-M00${m.id}`,
                  description: `Monthly internal emergency fund allocation for ${m.fullName} (${sm.monthYear})`,
                  performedBy: 'Treasurer / System'
                }
              });
            }
          }
        }
      }
    } catch (e) {
      console.warn('Notice ensuring Emergency Fund schema and seeds:', e);
    }

    // 4f. Idempotent Bank Statement Import & Debit/Credit Transactions Schema Setup
    try {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "BankStatementImport" (
          "id" TEXT NOT NULL,
          "fileName" TEXT NOT NULL,
          "fileType" TEXT NOT NULL,
          "fileHash" TEXT NOT NULL,
          "fileSize" INTEGER NOT NULL DEFAULT 0,
          "fileUrl" TEXT,
          "bankAccount" TEXT,
          "statementPeriod" TEXT,
          "totalRowsExtracted" INTEGER NOT NULL DEFAULT 0,
          "approvedCount" INTEGER NOT NULL DEFAULT 0,
          "excludedCount" INTEGER NOT NULL DEFAULT 0,
          "debitCount" INTEGER NOT NULL DEFAULT 0,
          "creditCount" INTEGER NOT NULL DEFAULT 0,
          "totalDebitAmount" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "totalCreditAmount" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "status" TEXT NOT NULL DEFAULT 'Completed',
          "importedBy" TEXT NOT NULL,
          "importedByEmail" TEXT,
          "notes" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "BankStatementImport_pkey" PRIMARY KEY ("id")
        );
      `);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "BankStatementImport_fileHash_key" ON "BankStatementImport"("fileHash");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "BankStatementImport_createdAt_idx" ON "BankStatementImport"("createdAt");`);

      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "BankStatementTransaction" (
          "id" TEXT NOT NULL,
          "importId" TEXT NOT NULL,
          "transactionDate" TIMESTAMP(3) NOT NULL,
          "transactionDateStr" TEXT NOT NULL,
          "description" TEXT NOT NULL,
          "reference" TEXT,
          "transactionType" TEXT NOT NULL,
          "debitAmount" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "creditAmount" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
          "balanceAfter" DOUBLE PRECISION,
          "bankAccount" TEXT,
          "statementPeriod" TEXT,
          "dedupFingerprint" TEXT NOT NULL,
          "status" TEXT NOT NULL DEFAULT 'Approved',
          "reconciliationStatus" TEXT NOT NULL DEFAULT 'Unreconciled',
          "matchedDepositId" INTEGER,
          "matchedDepositRef" TEXT,
          "reconciledAt" TIMESTAMP(3),
          "reconciledBy" TEXT,
          "reconciliationNotes" TEXT,
          "notes" TEXT,
          "createdBy" TEXT NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "BankStatementTransaction_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "BankStatementTransaction_importId_fkey" FOREIGN KEY ("importId") REFERENCES "BankStatementImport"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );
      `);
      await prisma.$executeRawUnsafe(`ALTER TABLE "BankStatementImport" ADD COLUMN IF NOT EXISTS "openingBalance" DOUBLE PRECISION;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "BankStatementImport" ADD COLUMN IF NOT EXISTS "closingBalance" DOUBLE PRECISION;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "BankStatementTransaction" ADD COLUMN IF NOT EXISTS "statementOrder" INTEGER NOT NULL DEFAULT 0;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "BankStatementTransaction" ADD COLUMN IF NOT EXISTS "valueDateStr" TEXT;`);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "BankStatementTransaction_dedupFingerprint_key" ON "BankStatementTransaction"("dedupFingerprint");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "BankStatementTransaction_transactionDate_idx" ON "BankStatementTransaction"("transactionDate");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "BankStatementTransaction_date_order_idx" ON "BankStatementTransaction"("transactionDate", "statementOrder");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "BankStatementTransaction_transactionType_idx" ON "BankStatementTransaction"("transactionType");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "BankStatementTransaction_importId_idx" ON "BankStatementTransaction"("importId");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "BankStatementTransaction_reference_idx" ON "BankStatementTransaction"("reference");`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "BankStatementTransaction_reconciliationStatus_idx" ON "BankStatementTransaction"("reconciliationStatus");`);
    } catch (e) {
      console.warn('Notice ensuring Bank Statement schema:', e);
    }



    // 5. Backfill any legacy Contribution rows missing memberId, month, or year
    const legacyRows = await prisma.contribution.findMany({
      where: {
        OR: [{ month: null }, { year: null }, { memberId: null }]
      }
    });

    if (legacyRows.length > 0) {
      const members = await prisma.member.findMany();
      const customIdToInit = new Map<string, (typeof initialContributions)[number]>();
      for (const ic of initialContributions) {
        customIdToInit.set(ic.id, ic);
      }

      for (const row of legacyRows) {
        let resolvedMemberId = row.memberId;
        const initMatch = row.customId ? customIdToInit.get(row.customId) : undefined;

        if (!resolvedMemberId && initMatch && !initMatch.payout) {
          const matchedMember = members.find(
            m => m.fullName.toLowerCase().trim() === initMatch.member.toLowerCase().trim()
          );
          if (matchedMember) {
            resolvedMemberId = matchedMember.id;
          }
        }

        const norm = normalizeMonthYear(row.month, row.year, row.monthYear);
        const isPayout = (row.payout && row.payout > 0) || (initMatch && initMatch.payout > 0);
        const paidAmt = Number(row.amount) || 0;
        const unsettledAmt = Number(row.unsettled) || 0;
        const expectedAmt = isPayout
          ? 0
          : paidAmt + unsettledAmt > 0
          ? paidAmt + unsettledAmt
          : 6000;
        const computedStatus = isPayout
          ? 'Payout'
          : paidAmt >= expectedAmt && expectedAmt > 0
          ? 'Fully Paid'
          : paidAmt > 0
          ? 'Partially Paid'
          : 'Unpaid';

        await prisma.contribution.update({
          where: { id: row.id },
          data: {
            memberId: resolvedMemberId,
            month: norm.monthName,
            year: norm.year,
            expectedAmount: expectedAmt,
            status: row.status && row.status !== 'Unpaid' ? row.status : computedStatus,
            paymentDate: row.paymentDate || (paidAmt > 0 ? norm.defaultDateStr : null),
            paymentReference: row.paymentReference || row.mpesaRef || row.bankRef || null
          }
        });
      }
    }

    // 5b. Ensure Simon Memia Wanjiru's authoritative December 2025 record (CNT-016) exists and is properly linked
    try {
      const simonMember = await prisma.member.findFirst({
        where: {
          OR: [
            { id: 1 },
            { fullName: { contains: 'Simon Memia', mode: 'insensitive' } }
          ]
        }
      });

      if (simonMember) {
        const existingSimonDec = await prisma.contribution.findFirst({
          where: {
            OR: [
              { customId: 'CNT-016' },
              { memberId: simonMember.id, month: 'December', year: 2025 },
              { remarks: { contains: 'Simon Memia' }, month: 'December', year: 2025 }
            ]
          }
        });

        if (!existingSimonDec) {
          const createdDec = await prisma.contribution.create({
            data: {
              customId: 'CNT-016',
              memberId: simonMember.id,
              month: 'December',
              year: 2025,
              monthYear: 'Dec 2025',
              expectedAmount: 6000.0,
              amount: 6000.0,
              unsettled: 0.0,
              creditBalance: 0.0,
              payout: 0.0,
              paymentDate: '01-Dec-2025',
              paymentMethod: 'M-Pesa',
              paymentReference: 'CNT-016-REF',
              status: 'Fully Paid',
              remarks: 'Monthly Contribution (Member: Simon Memia Wanjiru)'
            }
          });

          await prisma.contributionPayment.create({
            data: {
              contributionId: createdDec.id,
              memberId: simonMember.id,
              amount: 6000.0,
              paymentDate: '01-Dec-2025',
              paymentMethod: 'M-Pesa',
              reference: 'CNT-016-REF',
              remarks: 'Monthly Contribution (Member: Simon Memia Wanjiru)',
              recordedBy: 'System'
            }
          });
        } else if (!existingSimonDec.memberId || existingSimonDec.customId !== 'CNT-016') {
          await prisma.contribution.update({
            where: { id: existingSimonDec.id },
            data: {
              memberId: simonMember.id,
              customId: existingSimonDec.customId || 'CNT-016',
              month: 'December',
              year: 2025,
              monthYear: 'Dec 2025'
            }
          });
        }
      }
    } catch (e) {
      console.error('Error ensuring CNT-016 contribution record:', e);
    }

    // 6. STRICT OFFICIAL LOAN PORTFOLIO SYNC (Only if loans table is empty or explicitly forced)
    await syncOfficialLoansDataset();

    // 7. Ensure unique constraint & performance indexes and LoginLog columns exist idempotently
    const ddlQueries = [
      `CREATE UNIQUE INDEX IF NOT EXISTS "Contribution_memberId_month_year_key" ON "Contribution"("memberId", "month", "year")`,
      `CREATE INDEX IF NOT EXISTS "Contribution_month_year_idx" ON "Contribution"("month", "year")`,
      `CREATE INDEX IF NOT EXISTS "ContributionPayment_contributionId_idx" ON "ContributionPayment"("contributionId")`,
      `CREATE INDEX IF NOT EXISTS "ContributionPayment_memberId_idx" ON "ContributionPayment"("memberId")`,
      `CREATE INDEX IF NOT EXISTS "Loan_memberId_idx" ON "Loan"("memberId")`,
      `CREATE INDEX IF NOT EXISTS "Loan_status_idx" ON "Loan"("status")`,
      `CREATE INDEX IF NOT EXISTS "LoanRepayment_loanId_idx" ON "LoanRepayment"("loanId")`,
      `CREATE INDEX IF NOT EXISTS "LoanRepayment_memberId_idx" ON "LoanRepayment"("memberId")`,
      `ALTER TABLE "LoginLog" ADD COLUMN IF NOT EXISTS "fullName" TEXT`,
      `ALTER TABLE "LoginLog" ADD COLUMN IF NOT EXISTS "action" TEXT DEFAULT 'LOGIN'`,
      `ALTER TABLE "LoginLog" ADD COLUMN IF NOT EXISTS "sessionRef" TEXT`,
      `CREATE INDEX IF NOT EXISTS "LoginLog_createdAt_idx" ON "LoginLog"("createdAt")`,
      `CREATE INDEX IF NOT EXISTS "LoginLog_email_idx" ON "LoginLog"("email")`
    ];
    for (const q of ddlQueries) {
      try {
        await prisma.$executeRawUnsafe(q);
      } catch (ddlErr) {
        console.warn('Idempotent DDL warning:', ddlErr);
      }
    }

    globalForPrisma.schemaEnsured = true;
  } catch (err) {
    console.error('Warning during ensureDatabaseSchema:', err);
  }
}

/**
 * Synchronizes the Loan Portfolio table to contain strictly the 14 official loan records from PDF/Excel.
 * Only executes if the database has zero loans or when explicitly forced.
 * Strictly preserves all user edits, newly disbursed loans, and safe cancellations.
 */
export async function syncOfficialLoansDataset(force: boolean = false): Promise<void> {
  try {
    const existingLoanCount = await prisma.loan.count();

    // If loans already exist and not forced, NEVER delete or overwrite existing records!
    if (existingLoanCount > 0 && !force) {
      return;
    }

    console.log('[Official Loans Sync] Seeding Loan Portfolio dataset with the 14 official records from PDF...');

    // 1. Remove all existing repayments and loans (only on empty DB or forced reseed)
    await prisma.loanRepayment.deleteMany({});
    await prisma.loan.deleteMany({});

      // 2. Insert the 14 official records in exact descending order of issue date
      for (const item of OFFICIAL_LOAN_PORTFOLIO) {
        const issueDateUTC = toUTCMidnight(item.issueDateISO);
        const settlementDateUTC = item.settlementDateISO ? toUTCMidnight(item.settlementDateISO) : null;

        await prisma.loan.create({
          data: {
            id: item.id,
            memberId: item.memberId,
            issueDate: issueDateUTC,
            principal: item.principal,
            interest: item.interestAccrued,
            totalPayable: item.totalLoanAmount,
            paidAmount: item.totalPaid,
            principalPaid: item.principalRepaid,
            interestPaid: item.interestPaid,
            interestRate: item.monthlyInterestRate,
            interestMethod: item.interestMethod,
            compoundingFrequency: 'Monthly',
            durationMonths: item.durationMonths,
            repaymentTerms: 'Monthly Anniversary',
            allocationPolicy: 'Interest First',
            purpose: item.purpose,
            approvalRef: item.approvalRef,
            remarks: item.remarks,
            status: item.status,
            clearedDate: settlementDateUTC,
            completedPeriods: item.completedPeriods
          }
        });

        if (item.totalPaid > 0) {
          await prisma.loanRepayment.create({
            data: {
              loanId: item.id,
              memberId: item.memberId,
              paymentDate: settlementDateUTC || issueDateUTC,
              paymentDateStr: item.settlementDateStr || item.issueDateStr,
              amount: item.totalPaid,
              interestAllocated: item.interestPaid,
              principalAllocated: item.principalRepaid,
              paymentMethod: 'M-Pesa',
              reference: `SET-${item.id}`,
              remarks: 'Official Historical Settlement',
              recordedBy: 'Official Records'
            }
          });
        }
      }
      console.log('[Official Loans Sync] Successfully replaced loan portfolio with 14 official records.');
  } catch (err) {
    console.error('Error during syncOfficialLoansDataset:', err);
  }
}

export { prisma };
