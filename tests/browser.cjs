const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const root = process.env.TEST_URL || 'http://127.0.0.1:4173/';
const START = new Date('2026-12-08T12:00:00Z');
const WORK = 45 * 60 * 1000, BREAK = 15 * 60 * 1000;
const owner = { uid: 'max', email: 'maxbye@gmail.com', emailVerified: true };
const modules = {
  'firebase-app.js': 'export const initializeApp = () => ({});',
  'firebase-auth.js': `export const getAuth = () => window.testAuth;
    export class GoogleAuthProvider { setCustomParameters() {} }
    export const onAuthStateChanged = (_, fn) => { window.testAuthChanged = fn; queueMicrotask(() => fn(window.testAuth.currentUser)); };
    export const signInWithPopup = async () => { window.testAuth.currentUser = ${JSON.stringify(owner)}; await window.testAuthChanged(window.testAuth.currentUser); };`,
  'firebase-firestore.js': `export const getFirestore = () => ({});
    export const doc = (_, collection, id) => { if (collection !== 'calendar' || id !== 'calendar') throw Error('Wrong calendar document'); return {}; };
    export const serverTimestamp = () => 'server-confirmed';
    const snapshot = async () => { const value = await window.testRead(); if (value.denied) throw {code:'permission-denied'}; return { data: () => value.data, version: value.version, metadata: { fromCache: false, hasPendingWrites: false } }; };
    export const getDocFromServer = snapshot;
    export const onSnapshot = (_, opts, fn) => { window.testRefresh = async metadata => fn({...await snapshot(), ...(metadata ? {metadata} : {})}); return () => window.testRefresh = null; };
    export const runTransaction = async (_, fn) => {
      for(let attempt=0;attempt<5;attempt++) {
        let read, patch;
        await fn({get:async()=>{read=await snapshot();return read;},set:(_,value)=>patch=value});
        if(!patch)return;
        const result=await window.testCommit({version:read.version,patch});
        if(result.denied)throw {code:'permission-denied'};
        if(result.saved)return;
      }
      throw Error('Too many transaction conflicts');
    };`,
};
function database(data = {}) {
  return { data: structuredClone(data), version: 0, writes: 0, reads: 0, denyWrites: false, denyReads: false };
}
function merge(a, b) {
  for (const [key, value] of Object.entries(b)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) a[key] = merge(a[key] || {}, value);
    else a[key] = value;
  }
  return a;
}
async function setup(browser, db, { user = owner, time = START, legacy } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1040 } });
  await context.exposeBinding('testRead', () => { db.reads++; return db.denyReads ? {denied:true} : {data:structuredClone(db.data),version:db.version}; });
  await context.exposeBinding('testCommit', (_, { version, patch }) => {
    if (db.denyWrites) return { denied: true };
    if (version !== db.version) return { saved: false };
    merge(db.data, structuredClone(patch)); db.version++; db.writes++;
    return { saved: true };
  });
  await context.route('https://www.gstatic.com/firebasejs/**', route => route.fulfill({ contentType: 'text/javascript', body: modules[route.request().url().split('/').pop()] || '' }));
  await context.addInitScript(({ user, legacy }) => {
    window.testAuth = { currentUser: user };
    if (legacy && !localStorage.getItem('little-focus-v1')) localStorage.setItem('little-focus-v1', JSON.stringify(legacy));
  }, { user, legacy });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time }); await page.clock.pauseAt(new Date(time.getTime() + 1000));
  await page.goto(root, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.querySelector('#save-status').textContent.includes('Connecting'));
  if (user?.email === owner.email) await ready(page);
  return { page, context, errors };
}
async function ready(page) {
  await page.waitForFunction(() => document.querySelector('#save-status').textContent === 'Saved to Firebase.' && !document.querySelector('#start').disabled && document.querySelector('#start-label').textContent !== 'Loading…');
}
async function action(page, selector) { await page.click(selector); await ready(page); }
async function expectTime(page, clock) { await page.waitForFunction(clock => document.querySelector('#time').textContent === clock, clock); }
(async () => {
  const browser = await chromium.launch({ headless: true });
  fs.mkdirSync('.checks', { recursive: true });
  try {
    const db = database({ stamps:{kanji:{'2026-12-08':true}}, dailyCounts:{'2026-12-08':{kanji:8}}, capsules:{rewards:{keep:true}} });
    const app = await setup(browser, db), { page } = app;
    assert.equal(await page.locator('#time').textContent(), '45:00');
    await action(page, '#start'); assert.equal(db.data.pomodoroState.timer.status, 'running');
    await page.clock.fastForward(WORK / 2); await expectTime(page, '22:30');
    assert.equal(await page.locator('#timer-face').evaluate(e => e.style.getPropertyValue('--tint')), '0.5');
    await action(page, '#start'); assert.equal(db.data.pomodoroState.timer.status, 'paused');
    await page.clock.fastForward(10 * 60000); await expectTime(page, '22:30');
    await action(page, '#start'); await page.clock.fastForward(WORK / 2);
    await page.waitForFunction(async () => (await window.testRead()).data.dailyCounts?.['2026-12-08']?.pomodoroMinutes === 45); await ready(page);
    await expectTime(page, '15:00');
    assert.equal(db.data.pomodoroState.timer.phase, 'break');
    assert.equal(db.data.dailyCounts['2026-12-08'].pomodoroMinutes, 45);
    assert.equal(db.data.dailyCounts['2026-12-08'].kanji, 8); assert.equal(db.data.stamps.kanji['2026-12-08'], true); assert.equal(db.data.capsules.rewards.keep, true);
    // Clear browser storage: Firebase must restore both timer and preference by itself.
    db.data.pomodoroState.sound = false; db.version++; await page.evaluate(() => window.testRefresh()); await ready(page);
    await page.evaluate(() => localStorage.clear()); await page.reload(); await ready(page); await expectTime(page, '15:00');
    assert.equal(db.data.pomodoroState.sound, false);
    await page.clock.fastForward(BREAK / 2); await expectTime(page, '07:30');
    assert.equal(await page.locator('#timer-face').evaluate(e => e.style.getPropertyValue('--tint')), '0.5');
    await page.clock.fastForward(BREAK / 2);
    await page.waitForFunction(async () => (await window.testRead()).data.dailyCounts?.['2026-12-08']?.pomodoroCycles === 1); await ready(page);
    assert.equal(db.data.pomodoroState.timer.status, 'complete');
    await page.clock.fastForward(10 * WORK); assert.equal(db.data.dailyCounts['2026-12-08'].pomodoroMinutes, 45);
    await action(page, '#reset'); assert.equal(db.data.pomodoroState.timer.status, 'ready');
    await expectTime(page, '45:00'); assert.equal(db.data.dailyCounts['2026-12-08'].pomodoroMinutes,45);
    for (const width of [320,390,768,1280]) {
      await page.setViewportSize({width,height:900});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `Overflow at ${width}`);
      assert.equal(await page.locator('button:visible').count(), 2);
      assert.equal(await page.locator('header, nav, h1, h2, aside, footer').count(), 0);
      assert.equal((await page.locator('.timer-face').innerText()).trim(), '45:00');
      await page.screenshot({path:`.checks/minimal-${width}.png`});
    }
    assert.deepEqual(app.errors, []); await app.context.close();
    console.log('PASS: start/pause/resume/reset, atomic tomatoes and full cycles, color levels, Firebase-only reload/preferences, calendar preservation, mobile layouts.');

    const shared = database();
    const first = await setup(browser, shared); await action(first.page, '#start');
    await first.page.clock.fastForward(WORK / 2); await expectTime(first.page, '22:30');
    const second = await setup(browser, shared, {time:new Date(START.getTime()+WORK/2)});
    await expectTime(second.page, '22:30'); await action(second.page, '#start');
    await first.page.evaluate(() => window.testRefresh()); await expectTime(first.page, '22:30');
    assert.equal(await first.page.locator('#start-label').textContent(), 'Resume');
    // First device is now stale: second resets, first's pause/resume must not resurrect the timer.
    await action(second.page, '#reset');
    await action(first.page, '#start'); await expectTime(first.page, '45:00');
    assert.equal(shared.data.pomodoroState.timer.status, 'ready');
    assert.equal(shared.data.pomodoroSessions, undefined);
    assert.deepEqual(first.errors, []); assert.deepEqual(second.errors, []);
    await first.context.close(); await second.context.close();
    console.log('PASS: a second device restores the same timer, live snapshots update the first, and stale-device actions cannot overwrite a newer reset.');

    const signedOutDB = database({secret:'owner history'}), signedOut = await setup(browser,signedOutDB,{user:null});
    assert.equal(signedOutDB.reads, 0); assert.equal(signedOutDB.writes, 0);
    assert.equal(await signedOut.page.locator('#start-label').textContent(), 'Sign in to start');
    await action(signedOut.page, '#start');
    assert.equal(signedOutDB.data.pomodoroState.timer.status, 'ready');
    assert.deepEqual(signedOut.errors, []); await signedOut.context.close();
    console.log('PASS: signed-out pages do not read private data or create device-only timers; sign-in initializes Firebase.');

    const rejectedDB = database(), rejected = await setup(browser,rejectedDB);
    rejectedDB.denyWrites=true;
    await rejected.page.click('#start');
    await rejected.page.waitForFunction(() => document.querySelector('#save-status').textContent.includes('denied'));
    assert.equal(rejectedDB.data.pomodoroState.timer.status, 'ready'); await expectTime(rejected.page, '45:00');
    rejectedDB.denyWrites=false; await action(rejected.page, '#start'); await action(rejected.page, '#start');
    await rejected.context.setOffline(true); await rejected.page.clock.fastForward(WORK+BREAK);
    await expectTime(rejected.page, '00:00');
    assert.equal(rejectedDB.data.dailyCounts, undefined); assert.equal(rejectedDB.data.pomodoroState.timer.status, 'running');
    await rejected.context.setOffline(false);
    await rejected.page.waitForFunction(async () => (await window.testRead()).data.dailyCounts?.['2026-12-08']?.pomodoroCycles === 1); await ready(rejected.page);
    assert.equal(rejectedDB.data.dailyCounts['2026-12-08'].pomodoroMinutes,45);
    assert.equal(Object.keys(rejectedDB.data.pomodoroSessions).length,1);
    assert.deepEqual(rejected.errors, []); await rejected.context.close();
    console.log('PASS: denied saves retain the confirmed state; offline elapsed time is credited exactly once after reconnecting.');

    const legacyID='legacy-tomato';
    const legacySession={id:legacyID,date:'2026-12-08',completedAt:START.getTime()-60000,workMinutes:45};
    const legacyDB=database(), legacy=await setup(browser,legacyDB,{legacy:{timer:{phase:'break',status:'paused',remaining:BREAK,deadline:null,id:legacyID,workCompletedAt:legacySession.completedAt},sound:false,pending:{[legacyID]:legacySession}}});
    await legacy.page.waitForFunction(async () => (await window.testRead()).data.dailyCounts?.['2026-12-08']?.pomodoroMinutes === 45); await ready(legacy.page);
    assert.equal(legacyDB.data.pomodoroState.timer.phase,'break'); assert.equal(legacyDB.data.pomodoroState.sound,false);
    assert.equal(legacyDB.data.dailyCounts['2026-12-08'].pomodoroMinutes,45);
    const authoritative=structuredClone(legacyDB.data.pomodoroState);
    await legacy.page.evaluate(() => localStorage.setItem('little-focus-v1',JSON.stringify({timer:{phase:'work',status:'ready',remaining:2700000,deadline:null,id:null},sound:true})));
    await legacy.page.reload();await ready(legacy.page);
    assert.deepEqual(legacyDB.data.pomodoroState,authoritative);
    assert.deepEqual(legacy.errors, []);await legacy.context.close();
    console.log('PASS: an unsaved legacy timer and tomato migrate once; subsequent stale browser state never overwrites Firebase.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
