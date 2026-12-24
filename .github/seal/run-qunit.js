// Runs jsrsasign's upstream QUnit browser test pages (test/*.html) in headless
// Chrome and prints per-page results plus a summary. Exits non-zero if any
// assertion fails or a page never reports completion.
// Usage: node run-qunit.js <testDir> [filterRegex]
'use strict';
const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const testDir = path.resolve(process.argv[2] || 'test');
const filter = process.argv[3] ? new RegExp(process.argv[3]) : null;
const PAGE_TIMEOUT_MS = 10 * 60 * 1000;

const pages = fs.readdirSync(testDir)
  .filter((f) => f.endsWith('.html') && f !== 'index.html')
  .filter((f) => !filter || filter.test(f))
  .sort();

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--allow-file-access-from-files'],
  });
  const results = [];
  for (const file of pages) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    const started = Date.now();
    let r;
    try {
      await page.goto('file://' + path.join(testDir, file), { timeout: PAGE_TIMEOUT_MS });
      await page.waitForFunction(
        () => {
          const el = document.getElementById('qunit-testresult');
          return el && /completed/.test(el.textContent);
        },
        { timeout: PAGE_TIMEOUT_MS, polling: 500 },
      );
      r = await page.evaluate(() => {
        const res = document.getElementById('qunit-testresult');
        const num = (sel) => parseInt((res.querySelector(sel) || {}).textContent || '0', 10);
        const tests = Array.from(document.querySelectorAll('#qunit-tests > li'));
        const failedTests = tests.filter((li) => li.classList.contains('fail')).map((li) => {
          const name = (li.querySelector('.test-name') || {}).textContent || '?';
          const mod = (li.querySelector('.module-name') || {}).textContent;
          const msgs = Array.from(li.querySelectorAll('li.fail .test-message')).map((m) => m.textContent);
          return (mod ? mod + ' :: ' : '') + name + (msgs.length ? ' -- ' + msgs.join(' | ') : '');
        });
        return {
          tests: tests.length,
          testsPassed: tests.filter((li) => li.classList.contains('pass')).length,
          assertTotal: num('.total'),
          assertPassed: num('.passed'),
          assertFailed: num('.failed'),
          failedTests,
        };
      });
    } catch (e) {
      r = { error: String(e.message || e) };
    }
    await page.close();
    r.file = file;
    r.secs = ((Date.now() - started) / 1000).toFixed(1);
    r.pageErrors = errors;
    results.push(r);
    if (r.error) {
      console.log(`[QUNIT] ${file}: ERROR ${r.error} (${r.secs}s)`);
    } else {
      console.log(`[QUNIT] ${file}: tests ${r.testsPassed}/${r.tests} passed, assertions ${r.assertPassed}/${r.assertTotal} passed, ${r.assertFailed} failed (${r.secs}s)`);
    }
  }
  await browser.close();

  let tests = 0; let testsPassed = 0; let aTotal = 0; let aPassed = 0; let aFailed = 0;
  const bad = [];
  for (const r of results) {
    if (r.error) { bad.push(`${r.file}: did not complete: ${r.error}; page errors: ${r.pageErrors.join(' | ')}`); continue; }
    tests += r.tests; testsPassed += r.testsPassed;
    aTotal += r.assertTotal; aPassed += r.assertPassed; aFailed += r.assertFailed;
    for (const f of r.failedTests) bad.push(`${r.file}: FAILED ${f}`);
    if (r.tests === 0) bad.push(`${r.file}: no tests ran; page errors: ${r.pageErrors.join(' | ')}`);
  }
  console.log('==================== QUnit summary ====================');
  console.log(`pages run: ${results.length}`);
  console.log(`tests: ${testsPassed} passed of ${tests}`);
  console.log(`assertions: ${aPassed} passed, ${aFailed} failed, ${aTotal} total`);
  const skips = [];
  for (const file of pages) {
    const src = fs.readFileSync(path.join(testDir, file), 'utf8');
    const re = /\/\* SEAL-SKIP: (.*?) \*\/ if \(false\) test\("([^"]+)"/g;
    let m;
    while ((m = re.exec(src)) !== null) skips.push(`SKIPPED ${file} :: ${m[2]} -- reason: ${m[1]}`);
  }
  console.log(`skipped: ${skips.length}`);
  for (const s of skips) console.log(s);
  for (const b of bad) console.log(b);
  if (results.length === 0) { console.log('no QUnit pages selected'); }
  process.exit(bad.length || aFailed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
