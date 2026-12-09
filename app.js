import { freshTimer, validTimer, validCloudState, calendarPatch, remainingTime, advance, colorLevel, dateKey } from './timer.js?v=firebase-2';

const $ = selector => document.querySelector(selector);
const STORAGE = 'little-focus-v1';
let memory = { timer: freshTimer(), sound: true };
let cloudData = {}, cloud, syncing = false, updating = false, audio, lastDay, lastPhase, requestedSound;
let cloudText = 'Connecting to Firebase…', cloudStatus = {};
const hours = minutes => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(minutes / 60);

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
  if (lastDay !== dateKey(Date.now())) renderHistory();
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
  $('#work-tab').classList.toggle('current', working);
  $('#break-tab').classList.toggle('current', !working);
  $('#timer-heading').textContent = complete ? 'A little work. A proper rest.' : timer.status === 'paused' ? 'A moment on pause' : working ? 'A little space to focus' : 'A little time for you';
  $('#phase-caption').textContent = complete ? 'One full cycle. Come back when you’re ready.' : timer.status === 'paused' ? 'Take your time. Your timer will wait.' : working ? 'The color slowly fades down as you work.' : 'The color fills back up as you recharge.';
  $('#face-tag').textContent = complete ? 'CYCLE COMPLETE · NICELY DONE' : timer.status === 'paused' ? 'PAUSED · NO RUSH' : working ? '45 MINUTES · ONE THING' : '15 MINUTES · NO THING';
  $('#edge-label').textContent = complete ? 'READY WHEN YOU ARE.' : working ? 'BREATHE. BEGIN.' : 'STRETCH. STEP AWAY.';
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
  $('#sound').disabled = !cloud?.writable || busy;
  $('#next-step').textContent = complete ? 'Your next 45 minutes start with you.' : working ? 'Next up: a 15-minute break, automatically.' : 'Next up: a fresh focus, when you’re ready.';
  $('#sound').checked = requestedSound ?? memory.sound;
  if (lastPhase !== `${timer.phase}:${timer.status}`) { lastPhase = `${timer.phase}:${timer.status}`; renderHistory(); }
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
  $('#owner-login').textContent = cloudStatus.signedIn ? 'I am max · Reconnect' : 'I am max · Sign in';
}
function renderHistory() {
  const now = new Date(), today = dateKey(now);
  lastDay = today;
  const counts = cloudData.dailyCounts || {};
  const total = counts[today] || {};
  $('#today-date').textContent = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  $('#tomato-count').textContent = Math.floor((total.pomodoroMinutes || 0) / 45);
  $('#focus-hours').textContent = hours(total.pomodoroMinutes || 0);
  $('#cycle-count').textContent = total.pomodoroCycles || 0;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7);
  let minutes = 0;
  $('#week').replaceChildren();
  for (let index = 0; index < 7; index++) {
    const day = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index), key = dateKey(day);
    const amount = counts[key]?.pomodoroMinutes || 0, tomatoes = Math.floor(amount / 45);
    minutes += amount;
    const cell = document.createElement('div');
    cell.className = 'week-day' + (key === today ? ' today' : '');
    cell.dataset.date = key;
    cell.setAttribute('aria-label', `${day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}: ${tomatoes} tomatoes, ${hours(amount)} focus hours`);
    if (key === today) cell.setAttribute('aria-current', 'date');
    const label = document.createElement('span'); label.className = 'day-name';
    label.textContent = `${day.toLocaleDateString('en-GB', { weekday: 'short' })} ${day.getDate()}`;
    const result = document.createElement('span'); result.className = 'day-result';
    if (tomatoes) {
      const img = document.createElement('img'); img.src = 'assets/tomato.svg'; img.alt = '';
      result.append(img, document.createTextNode(`×${tomatoes}`));
    } else { result.textContent = '—'; result.classList.add('day-empty'); }
    const detail = document.createElement('span'); detail.className = 'day-hours'; detail.textContent = amount ? `${hours(amount)} h` : ' ';
    cell.append(label, result, detail); $('#week').append(cell);
  }
  $('#week-total').textContent = `${hours(minutes)} focus hours this week`;
  renderStatus();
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
$('#sound').addEventListener('change', async event => {
  const sound = event.target.checked;
  if (sound) unlockAudio();
  requestedSound = sound;
  try { await update('sound', sound); }
  finally { requestedSound = undefined; renderTimer(advance(memory.timer, Date.now()).timer); }
});
$('#owner-login').addEventListener('click', async () => { if (cloud) { await cloud.login(); void flush(); } else await loadCloud(); });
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
        renderTimer(advance(memory.timer, Date.now()).timer); renderHistory();
      },
      onStatus(text, status) {
        cloudText = text; cloudStatus = status; renderStatus(); renderTimer(advance(memory.timer, Date.now()).timer);
        if (status.ready && !status.busy) queueMicrotask(() => void tick());
      },
    });
  } catch { cloudText = 'Firebase unavailable. Reconnect to load your saved timer.'; renderStatus(); }
}
renderTimer(memory.timer); renderHistory();
void tick(); setInterval(() => void tick(), 500);
void loadCloud();
