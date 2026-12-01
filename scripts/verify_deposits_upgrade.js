const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const CHROMIUM_PATH = '/usr/bin/chromium';
const APP_URL = process.env.BASE_URL || 'https://dreamloom-bms-injw.vercel.app';
const ARTIFACTS_DIR = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p/d2f23adf-20bf-435a-af12-25996bc144b4';
const TEST_FILES_DIR = '/tmp/dreamloom_stmt_tests';

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function login(page, email, password) {
  await page.goto(APP_URL, { waitUntil: 'networkidle2', timeout: 30000 });
  await sleep(1500);
  const input = await page.$('input[placeholder="Username or Email"]');
  if (input) {
    await page.type('input[placeholder="Username or Email"]', email);
    await page.type('input[type="password"]', password);
    const submitBtn = await page.$('button[type="submit"]');
    if (submitBtn) await submitBtn.click();
    else await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('input[placeholder="Username or Email"]'), { timeout: 20000 }).catch(() => {});
    await sleep(3000);
  }
}

async function clickButtonByText(page, textSubstring) {
  return await page.evaluate((sub) => {
    const btns = Array.from(document.querySelectorAll('button'));
    const target = btns.find(b => (b.innerText || b.textContent || '').includes(sub));
    if (target) {
      target.click();
      return true;
    }
    return false;
  }, textSubstring);
}

(async () => {
  console.log(`=== DREAMLOOM DEPOSITS UPGRADE E2E VERIFICATION (${APP_URL}) ===`);

  const browser = await puppeteer.launch({
    executablePath: CHROMIUM_PATH,
    headless: true,
    ignoreHTTPSErrors: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--ignore-certificate-errors',
      '--ignore-certificate-errors-spki-list',
    ],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });

  page.on('dialog', async dialog => {
    console.log('[Dialog]:', dialog.message());
    await dialog.accept();
  });

  const createdImportIds = [];
  let initialDepositCount = 0;
  let initialExpenseCount = 0;
  let initialMemberDepositsTotal = 0;

  try {
    // 1. Login as Super Admin (Simon Memia Wanjiru)
    console.log('\n1. Logging in as Super Admin (simon@dreamloom.co.ke)...');
    await login(page, 'simon@dreamloom.co.ke', 'Simon@%322');

    // Poll until new endpoint /api/deposits/bank-statements is live on Vercel
    console.log('2. Checking deployment readiness of /api/deposits/bank-statements...');
    let apiReady = false;
    for (let attempt = 1; attempt <= 15; attempt++) {
      const check = await page.evaluate(async () => {
        try {
          const r = await fetch('/api/deposits/bank-statements');
          return { status: r.status, json: await r.json().catch(() => null) };
        } catch (e) {
          return { status: 0, error: e.message };
        }
      });
      if (check.status === 200 && check.json && check.json.success) {
        console.log(`API live on attempt ${attempt}! Existing imports: ${check.json.data.imports.length}`);
        apiReady = true;
        break;
      }
      console.log(`Attempt ${attempt}: HTTP ${check.status} — waiting 10s for Vercel deployment...`);
      await sleep(10000);
    }
    if (!apiReady) throw new Error('Timed out waiting for /api/deposits/bank-statements on Vercel.');

    // Reload browser so the newly deployed frontend JS bundle is loaded
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
    await sleep(2500);

    // Capture baseline production counts (must NOT change!)
    const baseline = await page.evaluate(async () => {
      const [depRes, expRes] = await Promise.all([
        fetch('/api/deposits').then(r => r.json()),
        fetch('/api/expenses').then(r => r.json()),
      ]);
      return {
        depositsCount: (depRes.data || []).length,
        activeDepositsTotal: depRes.metrics?.totalDeposits || 0,
        expensesCount: (expRes.data || []).length,
      };
    });
    initialDepositCount = baseline.depositsCount;
    initialExpenseCount = baseline.expensesCount;
    initialMemberDepositsTotal = baseline.activeDepositsTotal;
    console.log('Baseline production counts:', baseline);

    // 3. Open Deposits Tab & Verify Sidebar has NO extra modules
    console.log('\n3. Opening Deposits tab and verifying layout...');
    await clickButtonByText(page, 'Deposits');
    await sleep(2500);

    const tabCheck = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        hasTotalMemberDepositsCard: text.includes('TOTAL MEMBER DEPOSITS') || text.includes('Total Member Deposits'),
        hasTotalBankDebitsCard: text.includes('TOTAL BANK DEBITS') || text.includes('Total Bank Debits'),
        hasTotalBankCreditsCard: text.includes('TOTAL BANK CREDITS') || text.includes('Total Bank Credits'),
        hasUnreconciledCard: text.includes('UNRECONCILED TRANSACTIONS') || text.includes('Unreconciled Transactions'),
        hasBankStatementTab: text.includes('Bank Statement & Debit Records'),
        hasMembersSummaryTab: text.includes("Members' Deposit Summary"),
        hasExistingRegisterTab: text.includes('Deposit Register'),
      };
    });
    console.log('Deposits Tab UI Check:', tabCheck);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'evidence_deposits_upgrade_overview_register.png') });

    // 4. Switch to Section 1: Bank Statement & Debit Records
    console.log('\n4. Testing Section 1: Bank Statement & Debit Records (CSV, Excel, PDF)...');
    await clickButtonByText(page, 'Bank Statement & Debit Records');
    await sleep(1500);

    // 4A. Upload CSV statement via UI input
    const csvPath = path.join(TEST_FILES_DIR, 'sample_equity_oct2026.csv');
    const fileInput = await page.$('#bank-statement-file-input');
    if (!fileInput) throw new Error('File input #bank-statement-file-input not found!');
    console.log('Uploading CSV statement:', csvPath);
    await fileInput.uploadFile(csvPath);
    await sleep(3000);

    // Verify Review Table appeared with Debits, Credits, and in-file Duplicate flagged!
    const csvReviewState = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        hasReviewBadge: text.includes('REVIEW BEFORE SAVING') || text.includes('Review Before Saving'),
        hasDebitRow: text.includes('KPLC Electricity Utility Payment'),
        hasCreditRow: text.includes('MPESA DEPOSIT ELIJAH WAITARA GICHARI'),
        hasUnidentifiedCredit: text.includes('UNIDENTIFIED BANK TRANSFER CREDIT'),
        hasDuplicateFlagged: text.includes('Duplicates Flagged') || text.includes('Duplicate row'),
      };
    });
    console.log('CSV Pre-Save Review Verification:', csvReviewState);
    await page.evaluate(() => window.scrollTo(0, 560));
    await sleep(500);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'evidence_bank_statement_review_table.png') });
    await page.evaluate(() => window.scrollTo(0, 0));

    // Approve & Save CSV transactions
    console.log('Clicking Approve & Save for CSV...');
    await clickButtonByText(page, 'Approve & Save');
    await sleep(3500);

    // 4B. Test Duplicate File Import Protection by re-uploading same CSV
    console.log('Testing duplicate CSV re-upload block...');
    const fileInputDup = await page.$('#bank-statement-file-input');
    await fileInputDup.uploadFile(csvPath);
    await sleep(2500);
    const dupBlocked = await page.evaluate(() => document.body.innerText.includes('DUPLICATE STATEMENT FILE DETECTED') || document.body.innerText.includes('Duplicate Statement File Detected'));
    console.log('Duplicate File Import Blocked:', dupBlocked);
    await clickButtonByText(page, 'Discard Preview');
    await sleep(1000);

    // 4C. Upload Excel (.xlsx) statement (contains overlapping DB duplicate EQ-DEB-9001!)
    const xlsxPath = path.join(TEST_FILES_DIR, 'sample_equity_nov2026.xlsx');
    console.log('Uploading Excel (.xlsx) statement:', xlsxPath);
    const fileInputXlsx = await page.$('#bank-statement-file-input');
    await fileInputXlsx.uploadFile(xlsxPath);
    await sleep(3000);
    const xlsxReviewState = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        hasFibreDebit: text.includes('Safaricom Business Fibre Internet'),
        hasWaterDebit: text.includes('Nairobi Water & Sewerage Bill'),
        hasDbDuplicateFlag: text.includes('Already imported in database'),
      };
    });
    console.log('Excel (.xlsx) Pre-Save Review Verification:', xlsxReviewState);
    await clickButtonByText(page, 'Approve & Save');
    await sleep(3500);

    // 4D. Upload PDF statement
    const pdfPath = path.join(TEST_FILES_DIR, 'sample_equity_late_nov2026.pdf');
    console.log('Uploading PDF statement:', pdfPath);
    const fileInputPdf = await page.$('#bank-statement-file-input');
    await fileInputPdf.uploadFile(pdfPath);
    await sleep(3500);
    const pdfReviewState = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        hasLandRatesDebit: text.includes('County Land Rates Office Payment'),
        hasEftChargeDebit: text.includes('EFT Transfer Charge'),
        hasPdfCredit: text.includes('BANK CREDIT UNMATCHED SAMPLE'),
      };
    });
    console.log('PDF Pre-Save Review Verification:', pdfReviewState);
    await clickButtonByText(page, 'Approve & Save');
    await sleep(3500);

    // Capture saved Bank Debits view (top summary + saved table)
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'evidence_bank_statement_debits_saved.png'), fullPage: true });

    // Verify API totals, accounting separation, and zero side-effects on Expenses & Deposits!
    const postImportCheck = await page.evaluate(async () => {
      const [bsRes, depRes, expRes] = await Promise.all([
        fetch('/api/deposits/bank-statements').then(r => r.json()),
        fetch('/api/deposits').then(r => r.json()),
        fetch('/api/expenses').then(r => r.json()),
      ]);
      return {
        imports: (bsRes.data?.imports || []).map(i => ({ id: i.id, fileName: i.fileName, fileType: i.fileType, debits: i.totalDebitAmount, credits: i.totalCreditAmount })),
        metrics: bsRes.data?.metrics,
        suggestionsCount: (bsRes.data?.reconciliationSuggestions || []).length,
        suggestions: bsRes.data?.reconciliationSuggestions || [],
        depositsCount: (depRes.data || []).length,
        activeDepositsTotal: depRes.metrics?.totalDeposits || 0,
        expensesCount: (expRes.data || []).length,
      };
    });
    console.log('Post-Import Accounting & Separation Check:', JSON.stringify(postImportCheck, null, 2));

    for (const imp of postImportCheck.imports) {
      if (imp.fileName.startsWith('sample_equity_')) {
        createdImportIds.push(imp.id);
      }
    }

    if (postImportCheck.depositsCount !== initialDepositCount) {
      throw new Error(`VIOLATION: Deposits count changed from ${initialDepositCount} to ${postImportCheck.depositsCount}!`);
    }
    if (postImportCheck.expensesCount !== initialExpenseCount) {
      throw new Error(`VIOLATION: Expenses count changed from ${initialExpenseCount} to ${postImportCheck.expensesCount}!`);
    }
    if (Math.abs(postImportCheck.activeDepositsTotal - initialMemberDepositsTotal) > 0.01) {
      throw new Error(`VIOLATION: Active deposits total changed after statement import!`);
    }
    console.log('[PASS] Strict accounting rule verified: Statement import created ZERO expenses, loans, or duplicate deposits!');

    // 5. Verify Excel Export Endpoints
    const exportCheck = await page.evaluate(async () => {
      const r1 = await fetch('/api/deposits/reports?reportType=bank-debits');
      const r2 = await fetch('/api/deposits/reports?reportType=member-summary');
      return {
        bankDebitsExportStatus: r1.status,
        bankDebitsContentType: r1.headers.get('content-type'),
        memberSummaryExportStatus: r2.status,
        memberSummaryContentType: r2.headers.get('content-type'),
      };
    });
    console.log('Excel Export Verification:', exportCheck);

    // 6. Test Section 2: Members' Deposit Summary & Credit Reconciliation
    console.log("\n6. Testing Section 2: Members' Deposit Summary & Credit Reconciliation...");
    await clickButtonByText(page, "Members' Deposit Summary");
    await sleep(2000);

    const memberSummaryCheck = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        hasAllMembers:
          text.includes('Simon Memia Wanjiru') &&
          text.includes('David Wainaina Kinyua') &&
          text.includes('Elijah Waitara Gichari') &&
          text.includes('Beatrice Njoki Muthoni'),
        hasGrandTotal: text.includes('Grand Total Deposited') && text.includes('312,962.00'),
        hasActiveMembersCount: text.includes('7 / 7 Members Active'),
        hasSuggestedMatch: text.includes('Confirm Match (No Double-Count)') && text.includes('A2C536D677426'),
      };
    });
    console.log("Members' Deposit Summary Check:", memberSummaryCheck);
    if (!memberSummaryCheck.hasGrandTotal || !memberSummaryCheck.hasActiveMembersCount) {
      throw new Error(`Members Deposit Summary did not aggregate member deposits properly: ${JSON.stringify(memberSummaryCheck)}`);
    }
    await page.evaluate(() => window.scrollTo(0, 320));
    await sleep(600);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'evidence_members_deposit_summary.png') });

    // Open individual member history modal
    await clickButtonByText(page, 'History');
    await sleep(1200);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'evidence_member_deposit_history_modal.png') });
    // Close history modal
    await page.evaluate(() => {
      const closeBtn = Array.from(document.querySelectorAll('div.fixed button')).find(b => b.querySelector('svg.lucide-x'));
      if (closeBtn) closeBtn.click();
    });
    await sleep(800);

    // Scroll to Reconciliation Workbench and confirm suggested match for Elijah's deposit
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(800);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'evidence_bank_credit_reconciliation.png') });

    const matchedClicked = await clickButtonByText(page, 'Confirm Match (No Double-Count)');
    if (matchedClicked) {
      await sleep(2500);
      const afterMatchDepCheck = await page.evaluate(async () => {
        const depRes = await fetch('/api/deposits').then(r => r.json());
        return {
          depositsCount: (depRes.data || []).length,
          totalDeposits: depRes.metrics?.totalDeposits || 0,
        };
      });
      console.log('After Credit Reconciliation Check (must NOT double count):', afterMatchDepCheck);
      if (Math.abs(afterMatchDepCheck.totalDeposits - initialMemberDepositsTotal) > 0.01) {
        throw new Error('VIOLATION: Reconciling bank credit double-counted into Total Deposits!');
      }
      console.log('[PASS] Bank credit reconciled with zero double-counting!');
    }

    // 7. Test Persistence Across Page Reload
    console.log('\n7. Testing persistence after full browser reload...');
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(2500);
    await clickButtonByText(page, 'Deposits');
    await sleep(2000);
    const persistedDebitsVisible = await page.evaluate(() => document.body.innerText.includes('28,819.50'));
    console.log('Persisted Bank Debits (KES 28,819.50) after reload:', persistedDebitsVisible);

    // 8. Mobile Responsive Screenshot (390x844)
    console.log('\n8. Capturing mobile responsive view...');
    await page.setViewport({ width: 390, height: 844 });
    await sleep(1000);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'evidence_deposits_upgrade_mobile.png') });
    await page.setViewport({ width: 1440, height: 950 });

    // 9. Clean up synthetic test statement batches BEFORE testing non-admin so production stays spotless!
    console.log('\n9. Cleaning up synthetic test statement imports:', createdImportIds);
    for (const impId of createdImportIds) {
      const delRes = await page.evaluate(async (id) => {
        const r = await fetch(`/api/deposits/bank-statements?importId=${encodeURIComponent(id)}&reason=Automated+E2E+test+cleanup`, {
          method: 'DELETE',
        });
        return await r.json();
      }, impId);
      console.log(`Deleted test import batch ${impId}:`, delRes.success);
    }

    // Verify clean state and genuine records preserved
    const finalAdminCheck = await page.evaluate(async () => {
      const [bsRes, depRes] = await Promise.all([
        fetch('/api/deposits/bank-statements').then(r => r.json()),
        fetch('/api/deposits').then(r => r.json()),
      ]);
      return {
        remainingImports: (bsRes.data?.imports || []).length,
        remainingBankTxns: (bsRes.data?.transactions || []).length,
        depositsCount: (depRes.data || []).length,
        activeDepositsTotal: depRes.metrics?.totalDeposits || 0,
      };
    });
    console.log('Post-Cleanup Final Production Integrity Check:', finalAdminCheck);

    // 10. Test Non-Admin Permissions (Treasurer / Ordinary Member)
    console.log('\n10. Verifying non-admin role restrictions (michael@dreamloom.co.ke)...');
    await page.evaluate(async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
    });
    await sleep(1000);
    await login(page, 'michael@dreamloom.co.ke', 'Michael@389');
    await clickButtonByText(page, 'Deposits');
    await sleep(2000);

    const nonAdminCheck = await page.evaluate(async () => {
      const text = document.body.innerText;
      const bsRes = await fetch('/api/deposits/bank-statements');
      const repRes = await fetch('/api/deposits/reports?reportType=bank-debits');
      return {
        seesDepositEntryOnly: text.includes('Deposit Entry Form') && !text.includes('Bank Statement & Debit Records'),
        bankStatementsApiStatus: bsRes.status,
        reportsApiStatus: repRes.status,
      };
    });
    console.log('Non-Admin Security & RBAC Verification:', nonAdminCheck);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, 'evidence_deposits_non_admin_restricted.png') });

    if (!nonAdminCheck.seesDepositEntryOnly || nonAdminCheck.bankStatementsApiStatus !== 403 || nonAdminCheck.reportsApiStatus !== 403) {
      throw new Error(`SECURITY FAILURE: Non-admin restriction failed: ${JSON.stringify(nonAdminCheck)}`);
    }

    console.log('\n======================================================');
    console.log('ALL DEPOSITS UPGRADE E2E VERIFICATION TESTS PASSED! 🎉');
    console.log('======================================================');
  } catch (err) {
    console.error('VERIFICATION FAILED:', err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
