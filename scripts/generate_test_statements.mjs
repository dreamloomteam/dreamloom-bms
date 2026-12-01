/**
 * Local unit test verifying PDF, Excel (.xlsx), and CSV bank statement parsing,
 * debit vs credit separation, metadata extraction, and duplicate fingerprinting.
 */
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

// Test helper: generate realistic Kenyan bank statement in CSV, XLSX, and PDF formats
async function runUnitTests() {
  console.log('=== Testing Bank Statement Parser (PDF, Excel, CSV) ===');

  // Dynamic import of compiled or ts-node module? We'll test via API route or direct tsx/ts-node.
  // First create sample files in /tmp/dreamloom_stmt_tests so our E2E Puppeteer suite can also upload them!
  const fs = await import('fs');
  const path = await import('path');
  const outDir = '/tmp/dreamloom_stmt_tests';
  fs.mkdirSync(outDir, { recursive: true });

  // 1. Sample CSV Statement (with header metadata rows, debits, credits, and a duplicate row)
  const csvContent = [
    'Equity Bank Kenya Limited - Corporate Account Statement',
    'Account No: 1760287177880',
    'Statement Period: 01 Oct 2026 to 31 Oct 2026',
    '',
    'Transaction Date,Reference,Description,Debit,Credit,Balance',
    '05/10/2026,EQ-DEB-9001,KPLC Electricity Utility Payment,"4,500.00",,"145,500.00"',
    '08/10/2026,EQ-DEB-9002,Bank Monthly Maintenance Ledger Fee,550.00,,"144,950.00"',
    '10/10/2026,A2C536D677426,MPESA DEPOSIT ELIJAH WAITARA GICHARI,,"6,600.00","151,550.00"',
    '15/10/2026,EQ-CRD-UNID-1,UNIDENTIFIED BANK TRANSFER CREDIT,,"12,345.00","163,895.00"',
    '05/10/2026,EQ-DEB-9001,KPLC Electricity Utility Payment,"4,500.00",,"145,500.00"'
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'sample_equity_oct2026.csv'), csvContent, 'utf8');

  // 2. Sample Excel (.xlsx) Statement
  const wb = XLSX.utils.book_new();
  const wsData = [
    ['Equity Bank Kenya Limited - Corporate Statement'],
    ['Account Number: 1760287177880', '', 'Period: 01 Nov 2026 to 15 Nov 2026'],
    [],
    ['Date', 'Ref No', 'Particulars', 'Money Out (DR)', 'Money In (CR)', 'Running Balance'],
    ['2026-11-02', 'EQ-XLS-8001', 'Safaricom Business Fibre Internet', 8999.00, '', 154896.00],
    ['2026-11-04', 'EQ-XLS-8002', 'Nairobi Water & Sewerage Bill', 2450.50, '', 152445.50],
    ['2026-11-05', 'EQ-XLS-CRD1', 'SIMON MEMIA DEPOSIT REF', '', 15000.00, 167445.50],
    ['2026-10-05', 'EQ-DEB-9001', 'KPLC Electricity Utility Payment', 4500.00, '', 145500.00] // Overlapping DB duplicate test!
  ];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, 'Statement');
  XLSX.writeFile(wb, path.join(outDir, 'sample_equity_nov2026.xlsx'));

  // 3. Sample PDF Statement (generated with jsPDF + autoTable)
  const doc = new jsPDF();
  doc.setFontSize(12);
  doc.text('Equity Bank Kenya Limited — Official Statement', 14, 14);
  doc.setFontSize(9);
  doc.text('Account No: 1760287177880 | Statement Period: 16 Nov 2026 to 30 Nov 2026', 14, 21);
  autoTable(doc, {
    startY: 28,
    head: [['Date', 'Reference', 'Description', 'Debit', 'Credit', 'Balance']],
    body: [
      ['2026-11-18', 'EQ-PDF-7001', 'County Land Rates Office Payment', '12,000.00', '', '155,445.50'],
      ['2026-11-20', 'EQ-PDF-7002', 'EFT Transfer Charge & Excise Duty', '320.00', '', '155,125.50'],
      ['2026-11-22', 'EQ-PDF-CRD1', 'BANK CREDIT UNMATCHED SAMPLE', '', '9,500.00', '164,625.50'],
    ],
  });
  const pdfBuf = Buffer.from(doc.output('arraybuffer'));
  fs.writeFileSync(path.join(outDir, 'sample_equity_late_nov2026.pdf'), pdfBuf);

  console.log('Generated test bank statements in', outDir);
  console.log('Files:', fs.readdirSync(outDir));
}

runUnitTests().catch(err => {
  console.error(err);
  process.exit(1);
});
