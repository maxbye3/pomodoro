import { freshTimer, validTimer, validCloudState, calendarPatch, remainingTime, advance, colorLevel } from './timer.js?v=firebase-2';

const $ = selector => document.querySelector(selector);
const STORAGE = 'little-focus-v1';
let memory = { timer: freshTimer(), sound: true };
let cloudData = {}, cloud, syncing = false, updating = false, audio;
let cloudText = 'Connecting to Firebase…', cloudStatus = {};

function legacyRead() {
  try { return JSON.parse(localStorage.getItem(STORAGE)) || {}; } catch { return {}; }
}
function initialState() {
  const saved = legacyRead();
  try { if (localStorage.getItem('little-focus-firebase-migrated-v1')) return { timer: freshTimer(), sound: true }; } catch { /* Firebase works without browser storage. */ }
  return { timer: validTimer(saved.timer) ? saved.timer : freshTimer(), sound: saved.sound !== false };
}
function announce(events) {
  if (!events.length) return;
  const cycle = events.some(event => event.type === 'cycle');
  $('#announcement').textContent = cycle ? 'Break complete. A full cycle finished. Start your next focus when you are ready.' : '45 minutes complete. Tomato earned. Your 15-minute break has started.';
  if (memory.sound && document.visibilityState === 'visible') chime();
}
async function tick() {
  const { timer, events } = advance(memory.timer, Date.now());
  renderTimer(timer);
  if (cloud?.writable && !updating && !syncing) {
    if (!validCloudState(cloudData.pomodoroState)) await update('initialize');
    else if (events.length) await update('tick');
  }
  void flush();
}

async function update(action, sound) {
  if (!cloud?.writable || updating || syncing) return false;
  updating = true;
  const now = Date.now(), events = advance(memory.timer, now).events;
  try {
    const saved = await cloud.updateTimer({ action, now, revision: cloudData.pomodoroState?.revision || 0,
      id: crypto.randomUUID(), sound, initial: action === 'initialize' ? initialState() : undefined });
    if (saved) announce(events);
    return saved;
  } finally { updating = false; renderTimer(advance(memory.timer, Date.now()).timer); }
}

function renderTimer(timer) {
  const now = Date.now(), ms = remainingTime(timer, now), seconds = Math.ceil(ms / 1000);
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  const working = timer.phase === 'work', running = timer.status === 'running', complete = timer.status === 'complete';
  $('#time').textContent = clock;
  $('#time').setAttribute('aria-label', `${Math.floor(seconds / 60)} minutes ${seconds % 60} seconds remaining`);
  document.title = `${timer.status === 'ready' ? 'Little Focus' : clock + ' · ' + (working ? 'Focus' : 'Break')} · Pomodoro`;
  const level = colorLevel(timer, now);
  $('#timer-face').style.setProperty('--level', `${level * 100}%`);
  $('#timer-face').style.setProperty('--tint', level);
  $('#start-label').textContent = running ? 'Pause' : timer.status === 'paused' ? 'Resume' : complete ? 'Start next focus' : 'Start focus';
  $('#start-icon').textContent = running ? 'Ⅱ' : '▶';
  const busy = updating || syncing || cloudStatus.busy;
  const initializing = cloudStatus.ready && !validCloudState(cloudData.pomodoroState);
  $('#start').disabled = Boolean(busy || initializing);
  if (busy) $('#start-label').textContent = 'Saving…';
  else if (initializing) $('#start-label').textContent = 'Loading…';
  else if (!cloudStatus.signedIn) $('#start-label').textContent = 'Sign in to start';
  else if (!cloud?.writable) $('#start-label').textContent = 'Reconnect';
  $('#reset').disabled = timer.status === 'ready' || !cloud?.writable || busy;

}

function pendingSessions() {
  return Object.values(legacyRead().pending || {}).filter(session => {
    try { calendarPatch({}, session); } catch { return false; }
    return !cloudData.pomodoroSessions?.[session.id] || session.cycleCompletedAt && !cloudData.pomodoroSessions[session.id].cycleCompletedAt;
  });
}
async function pruneLegacySession(session) {
  const prune = () => {
    const saved = legacyRead();
    if (JSON.stringify(saved.pending?.[session.id]) === JSON.stringify(session)) {
      delete saved.pending[session.id];
      try { localStorage.setItem(STORAGE, JSON.stringify(saved)); } catch { /* Server IDs prevent repeat credit even if recovery storage is read-only. */ }
    }
  };
  if (navigator.locks) await navigator.locks.request('little-focus-timer', prune); else prune();
}
function renderStatus() {
  const count = pendingSessions().length;
  $('#save-status').textContent = count ? `${count} tomato${count === 1 ? '' : 'es'} waiting to sync. ${cloudText}` : cloudText;
}
async function flush() {
  if (syncing || updating || !cloud?.writable || !validCloudState(cloudData.pomodoroState)) return;
  syncing = true;
  try {
    // Each ID is committed in a transaction; retries and other tabs cannot double count it.
    for (const session of pendingSessions()) {
      if (!cloud.writable || !await cloud.save(session)) break;
      await pruneLegacySession(session);
    }
  } finally { syncing = false; renderStatus(); renderTimer(advance(memory.timer, Date.now()).timer); }
}
function chime() {
  if (!audio || audio.state !== 'running') return;
  for (const [index, frequency] of [523.25, 659.25].entries()) {
    const oscillator = audio.createOscillator(), volume = audio.createGain(), start = audio.currentTime + index * .24;
    oscillator.frequency.value = frequency; volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(.08, start + .02); volume.gain.exponentialRampToValueAtTime(.001, start + .6);
    oscillator.connect(volume); volume.connect(audio.destination); oscillator.start(start); oscillator.stop(start + .65);
  }
}
function unlockAudio() {
  try { const Context = window.AudioContext || window.webkitAudioContext; if (Context) { audio ||= new Context(); void audio.resume(); } } catch { /* Timer works without audio support. */ }
}
$('#start').addEventListener('click', async () => {
  unlockAudio();
  if (!cloud) { await loadCloud(); return; }
  if (!cloud.writable) { await cloud.login(); return; }
  if (!validCloudState(cloudData.pomodoroState)) { await update('initialize'); return; }
  await update('toggle');
});
$('#reset').addEventListener('click', async () => {
  if (await update('reset')) $('#announcement').textContent = 'Timer reset and saved to Firebase. Previously earned tomatoes are kept.';
});
window.addEventListener('storage', event => { if (event.key === STORAGE) void tick(); });
document.addEventListener('visibilitychange', () => void tick());
window.addEventListener('focus', () => void tick());
async function loadCloud() {
  try {
    const { connectCloud } = await import('./cloud.js?v=firebase-2');
    cloud = connectCloud({
      onData(data) {
        cloudData = data;
        const saved = data.pomodoroState;
        memory = validCloudState(saved) ? { timer: saved.timer, sound: saved.sound } : { timer: freshTimer(), sound: true };
        if (validCloudState(saved)) { try { localStorage.setItem('little-focus-firebase-migrated-v1', 'true'); } catch { /* Firebase remains authoritative. */ } }
        for (const session of Object.values(legacyRead().pending || {})) {
          const confirmed = data.pomodoroSessions?.[session?.id];
          if (confirmed && (!session.cycleCompletedAt || confirmed.cycleCompletedAt)) void pruneLegacySession(session);
        }
        renderTimer(advance(memory.timer, Date.now()).timer); renderStatus();
      },
      onStatus(text, status) {
        cloudText = text; cloudStatus = status; renderStatus(); renderTimer(advance(memory.timer, Date.now()).timer);
        if (status.ready && !status.busy) queueMicrotask(() => void tick());
      },
    });
  } catch { cloudText = 'Firebase unavailable. Reconnect to load your saved timer.'; renderStatus(); }
}
renderTimer(memory.timer); renderStatus();
void tick(); setInterval(() => void tick(), 500);
void loadCloud();
