const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const CHROMIUM_PATH = '/usr/bin/chromium';
const APP_URL = process.env.BASE_URL || 'https://dreamloom-bms-injw.vercel.app';
const ARTIFACTS_DIR = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p/d2f23adf-20bf-435a-af12-25996bc144b4';

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

(async () => {
  console.log('Creating pre-upgrade full database backup...');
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
      '--ignore-certificate-errors-spki-list'
    ]
  });

  const page = await browser.newPage();
  try {
    await page.goto(APP_URL, { waitUntil: 'networkidle2', timeout: 30000 });
    const isLoginScreen = await page.$('input[placeholder="Username or Email"]');
    if (isLoginScreen) {
      await page.type('input[placeholder="Username or Email"]', 'simon@dreamloom.co.ke');
      await page.type('input[type="password"]', 'Simon@%322');
      const submitBtn = await page.$('button[type="submit"]');
      if (submitBtn) await submitBtn.click();
      else await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('input[placeholder="Username or Email"]'), { timeout: 15000 }).catch(() => {});
      await sleep(2500);
    }

    const backupData = await page.evaluate(async () => {
      const endpoints = [
        { name: 'members', url: '/api/members' },
        { name: 'deposits', url: '/api/deposits' },
        { name: 'contributions', url: '/api/contributions' },
        { name: 'loans', url: '/api/loans' },
        { name: 'expenses', url: '/api/expenses' },
        { name: 'penalties', url: '/api/penalties' },
        { name: 'investments', url: '/api/investments' },
        { name: 'projects', url: '/api/projects' },
        { name: 'suppliers', url: '/api/suppliers' },
        { name: 'documents', url: '/api/documents' },
        { name: 'assets', url: '/api/assets' },
        { name: 'emergencyFund', url: '/api/emergency-fund' },
        { name: 'auditLogs', url: '/api/audit-logs' }
      ];
      const results = {};
      for (const ep of endpoints) {
        try {
          const res = await fetch(ep.url);
          const json = await res.json();
          results[ep.name] = json.data || json;
        } catch (err) {
          results[ep.name] = { error: err.message };
        }
      }
      return results;
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `db_backup_pre_deposits_upgrade_${timestamp}.json`;
    const localPath = path.join(process.cwd(), fileName);
    const artifactPath = path.join(ARTIFACTS_DIR, fileName);

    const payload = {
      backupTimestamp: new Date().toISOString(),
      purpose: 'Pre-upgrade backup before Deposits Tab upgrade (Bank Statement & Debit Records + Members Deposit Summary)',
      sourceUrl: APP_URL,
      summary: {
        members: Array.isArray(backupData.members) ? backupData.members.length : 0,
        deposits: Array.isArray(backupData.deposits) ? backupData.deposits.length : 0,
        contributions: Array.isArray(backupData.contributions) ? backupData.contributions.length : 0,
        loans: Array.isArray(backupData.loans) ? backupData.loans.length : 0,
        expenses: Array.isArray(backupData.expenses) ? backupData.expenses.length : 0
      },
      data: backupData
    };

    fs.writeFileSync(localPath, JSON.stringify(payload, null, 2));
    fs.writeFileSync(artifactPath, JSON.stringify(payload, null, 2));

    console.log('Backup created successfully:', fileName);
    console.log('Summary:', JSON.stringify(payload.summary, null, 2));
    if (Array.isArray(backupData.deposits)) {
      console.log('Sample deposit records (first 3):');
      backupData.deposits.slice(0, 3).forEach(d => {
        console.log(` - ${d.customId} | ${d.depositorName} | memberId=${d.memberId} | KES ${d.amount} | ref=${d.reference} | date=${d.date} | reversed=${d.isReversed}`);
      });
    }
    if (Array.isArray(backupData.members)) {
      console.log('Registered members:');
      backupData.members.forEach(m => {
        console.log(` - ID=${m.id} | ${m.fullName} | natId=${m.nationalId} | email=${m.email}`);
      });
    }
  } finally {
    await browser.close();
  }
})();
