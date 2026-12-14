import { freshTimer, validTimer, validCloudState, completedRound, manualRound, remainingTime, advance, toggle, colorLevel } from './timer.js?v=manual-1';
import { createAlerts } from './alerts.js?v=rounds-3';

const $ = selector => document.querySelector(selector);
const STORAGE = 'little-focus-rounds-v3', LEGACY = 'little-focus-v1';
const alerts = createAlerts();
let memory = { timer: freshTimer(), pending: {}, workAlertedFor: null };
let initialized = false, cloudData = {}, cloud, syncing = false;
let cloudText = 'Connecting to Firebase…', cloudStatus = {};

function parse(key) { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } }
function read() {
  const saved = parse(STORAGE);
  if (validTimer(saved.timer)) {
    memory = { timer: saved.timer, pending: saved.pending && typeof saved.pending === 'object' ? saved.pending : {}, workAlertedFor: saved.workAlertedFor || null };
    initialized = true;
  }
  return memory;
}
function persist(state) {
  memory = state; initialized = true;
  try { localStorage.setItem(STORAGE, JSON.stringify(state)); }
  catch { $('#save-status').textContent = 'Browser recovery storage is unavailable. Keep this page open until the round saves.'; }
}
async function locked(operation) {
  if (navigator.locks) return navigator.locks.request('little-focus-rounds-v3', operation);
  return operation();
}
function initializeFromCloud(data) {
  if (initialized || !cloudStatus.signedIn) return;
  const legacy = parse(LEGACY), remote = data.pomodoroState;
  const timer = validCloudState(remote) ? remote.timer : validTimer(legacy.timer) ? legacy.timer : freshTimer();
  const pending = Object.fromEntries(Object.values(legacy.pending || {}).filter(completedRound).map(session => [session.id, session]));
  persist({ timer, pending, workAlertedFor: timer.phase === 'break' ? timer.id : null });
}
function settle(state, now) {
  const { timer, events } = advance(state.timer, now);
  state.timer = timer;
  let workAlert;
  for (const { type, ...event } of events) {
    if (type === 'work' && state.workAlertedFor !== event.id) {
      state.workAlertedFor = event.id; workAlert = event;
    }
    if (type === 'cycle') state.pending[event.id] = event;
  }
  return { events, workAlert };
}
function announce({ events, workAlert }) {
  if (workAlert) {
    $('#announcement').textContent = '45 minutes complete. Your 15-minute break has started.';
    alerts.notifyWork(workAlert);
  } else if (events.some(event => event.type === 'cycle')) {
    $('#announcement').textContent = 'Full round complete. Saving your tomato and focus time.';
  }
}
async function tick() {
  if (!initialized && cloudStatus.ready) initializeFromCloud(cloudData);
  await locked(() => {
    const state = read(), result = settle(state, Date.now());
    if (result.events.length) { persist(state); announce(result); }
    renderTimer(state.timer); alerts.schedule(state.timer);
  });
  void flush();
}
function renderTimer(timer) {
  const now = Date.now(), seconds = Math.ceil(remainingTime(timer, now) / 1000);
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  const running = timer.status === 'running', complete = timer.status === 'complete';
  $('#time').textContent = clock;
  $('#time').setAttribute('aria-label', `${Math.floor(seconds / 60)} minutes ${seconds % 60} seconds remaining`);
  document.title = `${timer.status === 'ready' ? 'Little Focus' : clock + ' · ' + (timer.phase === 'work' ? 'Focus' : 'Break')} · Pomodoro`;
  const level = colorLevel(timer, now);
  $('#timer-face').style.setProperty('--level', `${level * 100}%`);
  $('#timer-face').style.setProperty('--tint', level);
  $('#start-label').textContent = !cloudStatus.signedIn ? 'Sign in to start' : running ? 'Pause' : timer.status === 'paused' ? 'Resume' : complete ? 'Start next focus' : 'Start focus';
  $('#start-icon').textContent = running ? 'Ⅱ' : '▶';
  $('#start').disabled = false;
  $('#reset').disabled = timer.status === 'ready';
}
function pendingRounds() {
  return Object.values(memory.pending).filter(session => completedRound(session) && !cloudData.pomodoroSessions?.[session.id]?.cycleCompletedAt);
}
function renderStatus() {
  const count = pendingRounds().length;
  $('#save-status').textContent = count && !syncing ? `${count} completed round${count === 1 ? '' : 's'} waiting to save. ${cloudText}` : cloudText;
}
async function flush() {
  if (syncing || !cloud?.writable || !pendingRounds().length) return;
  syncing = true;
  try {
    for (const session of pendingRounds()) {
      if (!cloud.writable || !await cloud.save(session)) break;
      await locked(() => {
        const state = read();
        if (state.pending[session.id]?.cycleCompletedAt === session.cycleCompletedAt) delete state.pending[session.id];
        persist(state);
      });
    }
  } finally { syncing = false; renderStatus(); }
}
$('#start').addEventListener('click', async () => {
  const audioReady = alerts.unlock();
  if (!cloud) { await loadCloud(); return; }
  if (!cloudStatus.signedIn) { await cloud.login(); return; }
  if (!cloudStatus.ready && navigator.onLine) void cloud.login();
  await locked(() => {
    if (!initialized) initializeFromCloud(cloudData);
    const state = read(), now = Date.now(), result = settle(state, now);
    state.timer = toggle(state.timer, now, crypto.randomUUID());
    persist(state); announce(result); renderTimer(state.timer);
    if (state.timer.status === 'paused') alerts.cancel();
  });
  void audioReady.then(() => alerts.schedule(memory.timer));
  void flush();
});
$('#add-sprint').addEventListener('click', async () => {
  if (!cloud) { await loadCloud(); return; }
  if (!cloudStatus.signedIn) { await cloud.login(); return; }
  if (!cloudStatus.ready && navigator.onLine) void cloud.login();
  await locked(() => {
    if (!initialized) initializeFromCloud(cloudData);
    const state = read();
    const session = manualRound(Date.now(), crypto.randomUUID());
    state.pending[session.id] = session;
    persist(state); renderStatus();
    $('#announcement').textContent = 'Sprint added. 45 focus minutes queued for today.';
  });
  void flush();
});
$('#reset').addEventListener('click', async () => {
  await locked(() => {
    const state = read(), result = settle(state, Date.now());
    state.timer = freshTimer(); state.workAlertedFor = null;
    persist(state); announce(result); alerts.cancel(); renderTimer(state.timer);
    $('#announcement').textContent = 'Timer reset. Previously completed rounds are kept.';
  });
  void flush();
});
window.addEventListener('storage', event => { if (event.key === STORAGE) void tick(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void alerts.unlock(); void tick(); });
window.addEventListener('pageshow', () => void tick());
window.addEventListener('focus', () => {
  void alerts.unlock(); void tick();
  if (cloudStatus.signedIn && !cloudStatus.ready && navigator.onLine) void cloud?.login();
});
async function loadCloud() {
  try {
    const { connectCloud } = await import('./cloud.js?v=manual-1');
    cloud = connectCloud({
      onData(data) { cloudData = data; initializeFromCloud(data); renderStatus(); },
      onStatus(text, status) {
        cloudText = text; cloudStatus = status;
        if (status.ready) initializeFromCloud(cloudData);
        renderStatus(); renderTimer(memory.timer);
        if (status.ready && !status.busy) queueMicrotask(() => void tick());
      },
    });
  } catch { cloudText = 'Firebase unavailable. Completed rounds stay here until you reconnect.'; renderStatus(); }
}
read(); renderTimer(memory.timer); renderStatus();
void tick(); setInterval(() => void tick(), 500);
void loadCloud();
