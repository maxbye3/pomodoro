const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const root = process.env.TEST_URL || 'http://127.0.0.1:4173/';
const START = new Date('2026-12-08T12:00:00Z');
const WORK = 45 * 60 * 1000, BREAK = 15 * 60 * 1000;
const owner = { uid: 'max', email: 'maxbye@gmail.com', emailVerified: true };
const modules = {
  'firebase-app.js': 'export const initializeApp = () => ({});',
  'firebase-auth.js': `export const getAuth = () => window.testDB.auth;
    export class GoogleAuthProvider { setCustomParameters() {} }
    export const onAuthStateChanged = (_, fn) => { window.testDB.authChanged = fn; queueMicrotask(() => fn(window.testDB.auth.currentUser)); };
    export const signInWithPopup = async () => { window.testDB.auth.currentUser = ${JSON.stringify(owner)}; await window.testDB.authChanged(window.testDB.auth.currentUser); };`,
  'firebase-firestore.js': `export const getFirestore = () => ({});
    export const doc = (_, collection, id) => { if (collection !== 'calendar' || id !== 'calendar') throw Error('Wrong calendar document'); return {}; };
    export const serverTimestamp = () => 'server-confirmed';
    const snapshot = () => ({ data: () => structuredClone(window.testDB.data), metadata: { fromCache: false, hasPendingWrites: false } });
    export const getDocFromServer = async () => { if (window.testDB.denied) throw {code: 'permission-denied'}; return snapshot(); };
    export const onSnapshot = (_, opts, fn) => { window.testDB.snapshotChanged = () => fn(snapshot()); return () => window.testDB.snapshotChanged = null; };
    const merge = (a, b) => { for (const [k, v] of Object.entries(b)) { if (v && typeof v === 'object' && !Array.isArray(v)) a[k] = merge(a[k] || {}, v); else a[k] = v; } return a; };
    export const runTransaction = async (_, fn) => { if (window.testDB.denied) throw {code: 'permission-denied'}; await fn({get: async () => snapshot(), set: (_, patch) => { merge(window.testDB.data, patch); window.testDB.writes++; }}); };`,
};
async function setup(browser, signedIn = true, data = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1040 } });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await context.route('https://www.gstatic.com/firebasejs/**', route => route.fulfill({ contentType: 'text/javascript', body: modules[route.request().url().split('/').pop()] || '' }));
  await context.addInitScript(({ user, data }) => { window.testDB = { auth: { currentUser: user }, data, writes: 0, denied: false }; }, { user: signedIn ? owner : null, data });
  await page.clock.install({ time: START });
  await page.clock.pauseAt(new Date(START.getTime() + 1000));
  await page.goto(root);
  await page.waitForFunction(() => document.querySelector('#save-status').textContent.includes('calendar.') || document.querySelector('#save-status').textContent.includes('Sign in'));
  return { page, context, errors };
}
async function waitSaved(page, tomatoes) {
  await page.waitForFunction(n => document.querySelector('#tomato-count').textContent === String(n), tomatoes);
  await page.waitForFunction(() => document.querySelector('#save-status').textContent === 'Saved to your calendar.');
}
(async () => {
  const browser = await chromium.launch({ headless: true });
  fs.mkdirSync('.checks', { recursive: true });
  try {
    // Real UI -> simulated Firebase SDK transaction -> confirmed counts -> calendar UI.
    const { page, context, errors } = await setup(browser, true, { stamps: { kanji: { '2026-12-08': true } }, dailyCounts: { '2026-12-08': { kanji: 8 } }, capsules: { rewards: { keep: true } } });
    assert.equal(await page.locator('#time').textContent(), '45:00');
    await page.screenshot({ path: '.checks/desktop.png', fullPage: true });
    await page.click('#start'); await page.clock.fastForward(WORK / 2);
    await page.waitForFunction(() => document.querySelector('#time').textContent === '22:30');
    assert.equal(await page.locator('#timer-face').evaluate(e => e.style.getPropertyValue('--tint')), '0.5');
    await page.click('#start'); await page.clock.fastForward(10 * 60000);
    assert.equal(await page.locator('#time').textContent(), '22:30');
    assert.equal(await page.locator('#start-label').textContent(), 'Resume');
    await page.click('#start'); await page.clock.fastForward(WORK / 2);
    await page.waitForFunction(() => document.querySelector('#time').textContent === '15:00');
    await waitSaved(page, 1);
    assert.equal(await page.locator('#focus-hours').textContent(), '0.75');
    assert.equal(await page.locator('#cycle-count').textContent(), '0');
    assert.equal(await page.locator('#timer-face').evaluate(e => e.style.getPropertyValue('--tint')), '0');
    let saved = await page.evaluate(() => window.testDB.data);
    assert.equal(saved.dailyCounts['2026-12-08'].kanji, 8); assert.equal(saved.stamps.kanji['2026-12-08'], true);
    assert.equal(saved.capsules.rewards.keep, true);
    await page.clock.fastForward(BREAK / 2);
    await page.waitForFunction(() => document.querySelector('#time').textContent === '07:30');
    assert.equal(await page.locator('#timer-face').evaluate(e => e.style.getPropertyValue('--tint')), '0.5');
    await page.screenshot({ path: '.checks/break.png', fullPage: true });
    await page.clock.fastForward(BREAK / 2);
    await page.waitForFunction(() => document.querySelector('#cycle-count').textContent === '1');
    await page.clock.fastForward(10 * WORK);
    assert.equal(await page.locator('#start-label').textContent(), 'Start next focus');
    assert.equal(await page.locator('#tomato-count').textContent(), '1');
    assert.equal(await page.locator('#timer-face').evaluate(e => e.style.getPropertyValue('--tint')), '1');
    await page.click('#reset');
    assert.equal(await page.locator('#time').textContent(), '45:00');
    assert.equal(await page.locator('#tomato-count').textContent(), '1');
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `Overflow at ${width}`);
      if (width === 390) await page.screenshot({ path: '.checks/mobile.png', fullPage: true });
    }
    assert.deepEqual(errors, []); await context.close();
    console.log('PASS: 45/15 flow, pause/resume, both color directions, saved counts, reset, no extra cycles, calendar preservation, 320–1280px layouts.');

    // A signed-out reload midway through a break must still save both work and cycle later.
    const offline = await setup(browser, false);
    await offline.page.click('#start'); await offline.page.clock.fastForward(WORK);
    await offline.page.waitForFunction(() => document.querySelector('#save-status').textContent.includes('waiting to sync'));
    assert.equal(await offline.page.locator('#tomato-count').textContent(), '0');
    await offline.page.reload();
    await offline.page.waitForFunction(() => document.querySelector('#time').textContent === '15:00');
    await offline.page.clock.fastForward(BREAK);
    await offline.page.waitForFunction(() => document.querySelector('#start-label').textContent === 'Start next focus');
    await offline.page.click('#owner-login'); await waitSaved(offline.page, 1);
    assert.equal(await offline.page.locator('#cycle-count').textContent(), '1');
    assert.equal(await offline.page.evaluate(() => window.testDB.writes), 1);
    assert.deepEqual(offline.errors, []); await offline.context.close();
    console.log('PASS: signed-out completion and break reload retain pending tomatoes; sign-in syncs work and full cycle once.');

    const denied = await setup(browser);
    await denied.page.evaluate(() => window.testDB.denied = true);
    await denied.page.click('#start'); await denied.page.clock.fastForward(WORK);
    await denied.page.waitForFunction(() => document.querySelector('#save-status').textContent.includes('denied'));
    assert.equal(await denied.page.locator('#tomato-count').textContent(), '0');
    assert.equal(await denied.page.evaluate(() => window.testDB.writes), 0);
    await denied.page.evaluate(() => window.testDB.denied = false);
    await denied.page.click('#owner-login'); await waitSaved(denied.page, 1);
    assert.equal(await denied.page.evaluate(() => window.testDB.writes), 1);
    assert.deepEqual(denied.errors, []); await denied.context.close();
    console.log('PASS: rejected writes remain pending and retry safely after reconnect.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
