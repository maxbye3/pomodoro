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
    window.testAuth = { currentUser: user }; window.workAlerts = []; window.vibrations = []; Object.defineProperty(navigator, 'vibrate', {configurable:true,value:pattern=>{window.vibrations.push(pattern);return true;}}); window.addEventListener('pomodoro:work-alert', event=>window.workAlerts.push(event.detail.id));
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
  await page.waitForFunction(() => !document.querySelector('#save-status').textContent.includes('Loading') && !document.querySelector('#save-status').textContent.includes('Saving completed') && document.querySelector('#start-label').textContent !== 'Sign in to start');
}
async function action(page, selector) { await page.click(selector); await ready(page); }
async function waitDatabase(db, check) { const deadline=Date.now()+15000; while(!check(db.data)) { if(Date.now()>deadline)throw Error('Database condition did not become true: '+JSON.stringify(db.data));await new Promise(resolve=>setTimeout(resolve,20)); } }
async function expectTime(page, clock) { await page.waitForFunction(clock => document.querySelector('#time').textContent === clock, clock); }
(async () => {
  const browser = await chromium.launch({ headless: true });
  fs.mkdirSync('.checks', { recursive: true });
  try {
    const db=database({stamps:{kanji:{'2026-12-08':true}},dailyCounts:{'2026-12-08':{kanji:8}},capsules:{rewards:{keep:true}}});
    const app=await setup(browser,db), {page}=app;
    assert.equal(db.writes,0,'opening the timer does not write to Firebase');
    const reads=db.reads;
    await action(page,'#start');await page.clock.fastForward(10000);
    assert.equal(db.writes,0);assert.equal(db.reads,reads,'countdown ticks do not read Firebase either');
    await action(page,'#start');await page.clock.fastForward(60000);await expectTime(page,'44:50');
    await action(page,'#start');await page.clock.fastForward(WORK-10000);
    await expectTime(page,'15:00');
    assert.equal(db.writes,0,'45-minute boundary only starts the break and alarm');
    assert.equal(await page.evaluate(()=>window.workAlerts.length),1);
    assert.deepEqual(await page.evaluate(()=>window.vibrations.filter(Array.isArray)),[[100,80,100]]);
    await page.clock.fastForward(BREAK-1000);await expectTime(page,'00:01');
    assert.equal(db.writes,0,'no save before the break ends');
    await page.clock.fastForward(1000);
    await waitDatabase(db,data=>data.dailyCounts?.['2026-12-08']?.pomodoroCycles===1);
    await ready(page);
    assert.equal(db.writes,1,'exactly one transaction for the full round');
    assert.equal(db.data.dailyCounts['2026-12-08'].pomodoroMinutes,45);
    assert.equal(db.data.dailyCounts['2026-12-08'].kanji,8);assert.equal(db.data.stamps.kanji['2026-12-08'],true);assert.equal(db.data.capsules.rewards.keep,true);
    await page.clock.fastForward(10*WORK);await action(page,'#reset');
    assert.equal(db.writes,1,'idle time and reset do not write');
    await page.reload();await ready(page);await expectTime(page,'45:00');
    assert.equal(db.writes,1,'reload does not re-save the round');
    for(const width of [320,390,768,1280]){
      await page.setViewportSize({width,height:900});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      assert.equal(await page.locator('button:visible').count(),3);
      assert.equal(await page.locator('header,nav,h1,h2,aside,footer').count(),0);
    }
    assert.deepEqual(app.errors,[]);await app.context.close();
    console.log('PASS: zero countdown/start/pause/reset/45-minute writes or periodic reads; one save after 45 + 15; gong/vibration once; calendar preserved; minimal mobile UI intact.');

    const manualDB=database(),manual=await setup(browser,manualDB);
    await action(manual.page,'#add-sprint');
    await waitDatabase(manualDB,data=>data.dailyCounts?.['2026-12-08']?.pomodoroCycles===1);
    await ready(manual.page);await expectTime(manual.page,'45:00');
    assert.equal(manualDB.data.dailyCounts['2026-12-08'].pomodoroMinutes,45);
    assert.equal(manualDB.data.pomodoroState,undefined);
    await action(manual.page,'#start');
    const timerBefore=await manual.page.evaluate(()=>JSON.parse(localStorage.getItem('little-focus-rounds-v3')).timer);
    await manual.context.setOffline(true);
    await action(manual.page,'#add-sprint');
    assert.equal(manualDB.writes,1);
    assert.deepEqual(await manual.page.evaluate(()=>JSON.parse(localStorage.getItem('little-focus-rounds-v3')).timer),timerBefore);
    manualDB.denyReads=true;
    await manual.context.setOffline(false);
    await manual.page.reload();await ready(manual.page);
    assert.equal(manualDB.writes,1);
    manualDB.denyReads=false;
    await manual.context.setOffline(true);await manual.context.setOffline(false);
    await waitDatabase(manualDB,data=>data.dailyCounts?.['2026-12-08']?.pomodoroCycles===2);
    await ready(manual.page);
    assert.equal(manualDB.data.dailyCounts['2026-12-08'].pomodoroMinutes,90);
    assert.equal(manualDB.writes,2);
    await manual.page.reload();await ready(manual.page);assert.equal(manualDB.writes,2);
    assert.deepEqual(manual.errors,[]);await manual.context.close();
    console.log('PASS: manual sprints save once, preserve the timer, and survive offline reload and reconnect.');

    const sleepDB=database(),sleep=await setup(browser,sleepDB);
    await action(sleep.page,'#start');
    // Freeze callbacks while advancing wall-clock time, like a screen-locked browser.
    await sleep.page.clock.setSystemTime(new Date(START.getTime()+WORK+5*60000+1000));
    await sleep.page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await expectTime(sleep.page,'10:00');
    assert.equal(sleepDB.writes,0);assert.equal(await sleep.page.evaluate(()=>window.workAlerts.length),1);
    await sleep.page.reload();await ready(sleep.page);await expectTime(sleep.page,'10:00');
    assert.equal(sleepDB.writes,0);assert.equal(await sleep.page.evaluate(()=>window.workAlerts.length),0,'a reload does not repeat the work alarm');
    await sleep.page.clock.setSystemTime(new Date(START.getTime()+WORK+BREAK+1000));
    await sleep.page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
    await waitDatabase(sleepDB,data=>data.dailyCounts?.['2026-12-08']?.pomodoroCycles===1);
    await sleep.page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await sleep.page.clock.runFor(2000);assert.equal(sleepDB.writes,1);
    assert.deepEqual(sleep.errors,[]);await sleep.context.close();
    console.log('PASS: clock stays accurate when callbacks stop; screen-return/reload catches up correctly and saves the completed round once.');

    const offlineDB=database(),offline=await setup(browser,offlineDB);
    await action(offline.page,'#start');await offline.context.setOffline(true);
    await offline.page.clock.fastForward(WORK+BREAK);await expectTime(offline.page,'00:00');
    assert.equal(offlineDB.writes,0);
    await offline.context.setOffline(false);
    await waitDatabase(offlineDB,data=>data.dailyCounts?.['2026-12-08']?.pomodoroCycles===1);
    assert.equal(offlineDB.writes,1);await offline.page.reload();await ready(offline.page);assert.equal(offlineDB.writes,1);
    assert.deepEqual(offline.errors,[]);await offline.context.close();
    console.log('PASS: a fully completed offline round waits for reconnect, then saves once without replay on reload.');

    const deniedDB=database(),denied=await setup(browser,deniedDB);
    await action(denied.page,'#start');deniedDB.denyWrites=true;
    await denied.page.clock.fastForward(WORK+BREAK);
    await denied.page.waitForFunction(()=>document.querySelector('#save-status').textContent.includes('denied'));
    assert.equal(deniedDB.writes,0);assert.equal(deniedDB.data.dailyCounts,undefined);
    await denied.page.clock.runFor(10000);assert.equal(deniedDB.writes,0);
    deniedDB.denyWrites=false;await denied.context.setOffline(true);await denied.context.setOffline(false);
    await waitDatabase(deniedDB,data=>data.dailyCounts?.['2026-12-08']?.pomodoroCycles===1);
    assert.equal(deniedDB.writes,1);assert.deepEqual(denied.errors,[]);await denied.context.close();
    console.log('PASS: a failed completed-round save stays recoverable and retries after reconnect without duplicate credit.');

    const partialDB=database(),partial=await setup(browser,partialDB);
    await action(partial.page,'#start');await partial.page.clock.fastForward(WORK);await expectTime(partial.page,'15:00');
    await action(partial.page,'#reset');await partial.page.clock.fastForward(BREAK);
    assert.equal(partialDB.writes,0,'resetting partway through the break does not save an incomplete round');
    assert.deepEqual(partial.errors,[]);await partial.context.close();
    const guestDB=database({secret:'owner'}),guest=await setup(browser,guestDB,{user:null});
    assert.equal(guestDB.reads,0);assert.equal(guestDB.writes,0);
    await action(guest.page,'#start');assert.equal(guestDB.writes,0,'sign-in alone does not save a timer');
    assert.deepEqual(guest.errors,[]);await guest.context.close();
    console.log('PASS: incomplete rounds are not saved; signed-out privacy and sign-in are preserved without eager Firebase writes.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
