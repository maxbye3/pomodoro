import { WORK, BREAK, freshTimer, validTimer, remainingTime, advance, toggle, colorLevel, dateKey } from './timer.js';

const $ = selector => document.querySelector(selector);
const STORAGE = 'little-focus-v1';
let memory = { timer: freshTimer(), pending: {}, sound: true };
let cloudData = {}, cloud, syncing = false, audio, lastDay, lastPhase;
let cloudText = 'Connecting to your calendar…', cloudStatus = {};
const hours = minutes => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(minutes / 60);

function read() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE));
    if (saved && validTimer(saved.timer)) {
      memory = { timer: saved.timer, pending: saved.pending && typeof saved.pending === 'object' ? saved.pending : {}, sound: saved.sound !== false };
    }
  } catch { /* A damaged or unavailable store does not stop the timer. */ }
  return structuredClone(memory);
}
function persist(state) {
  memory = state;
  try { localStorage.setItem(STORAGE, JSON.stringify(state)); }
  catch { $('#storage-error').hidden = false; $('#storage-error').textContent = 'Browser storage is unavailable. Keep this page open so your timer and unsaved tomatoes are not lost.'; }
}
async function locked(operation) {
  if (navigator.locks) return navigator.locks.request('little-focus-timer', operation);
  return operation();
}
function settle(state, now) {
  const result = advance(state.timer, now);
  state.timer = result.timer;
  for (const event of result.events) {
    if (event.type === 'work') {
      const { type, ...record } = event;
      state.pending[event.id] = record;
    } else {
      const { type, ...completed } = event;
      const record = state.pending[event.id] || cloudData.pomodoroSessions?.[event.id] || completed;
      state.pending[event.id] = { ...record, cycleCompletedAt: event.cycleCompletedAt };
    }
  }
  return result.events;
}
function announce(events) {
  if (!events.length) return;
  const cycle = events.some(event => event.type === 'cycle');
  $('#announcement').textContent = cycle ? 'Break complete. A full cycle finished. Start your next focus when you are ready.' : '45 minutes complete. Tomato earned. Your 15-minute break has started.';
  if (memory.sound && document.visibilityState === 'visible') chime();
}
async function tick() {
  await locked(() => {
    const state = read(), events = settle(state, Date.now());
    if (events.length) { persist(state); announce(events); }
    renderTimer(state.timer);
  });
  if (lastDay !== dateKey(Date.now())) renderHistory();
  void flush();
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
  $('#reset').disabled = timer.status === 'ready';
  $('#next-step').textContent = complete ? 'Your next 45 minutes start with you.' : working ? 'Next up: a 15-minute break, automatically.' : 'Next up: a fresh focus, when you’re ready.';
  $('#sound').checked = memory.sound;
  if (lastPhase !== `${timer.phase}:${timer.status}`) { lastPhase = `${timer.phase}:${timer.status}`; renderHistory(); }
}

function pendingSessions() {
  return Object.values(memory.pending).filter(session => !cloudData.pomodoroSessions?.[session.id]
    || session.cycleCompletedAt && !cloudData.pomodoroSessions[session.id].cycleCompletedAt);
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
  if (syncing || !cloud?.writable) return;
  syncing = true;
  try {
    // Each ID is committed in a transaction; retries and other tabs cannot double count it.
    for (const session of pendingSessions()) {
      if (!cloud.writable || !await cloud.save(session)) break;
      await locked(() => {
        const state = read(), pending = state.pending[session.id];
        if (pending && JSON.stringify(pending) === JSON.stringify(session)) delete state.pending[session.id];
        persist(state);
      });
    }
  } finally { syncing = false; renderStatus(); }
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
  await locked(() => {
    const state = read(), now = Date.now(), events = settle(state, now);
    state.timer = toggle(state.timer, now, crypto.randomUUID());
    persist(state); announce(events); renderTimer(state.timer);
  });
  void flush();
});
$('#reset').addEventListener('click', async () => {
  await locked(() => {
    const state = read(), events = settle(state, Date.now());
    state.timer = freshTimer(); persist(state); announce(events); renderTimer(state.timer);
    $('#announcement').textContent = 'Timer reset. Previously earned tomatoes are kept.';
  });
});
$('#sound').addEventListener('change', async event => {
  const sound = event.target.checked;
  if (sound) unlockAudio();
  await locked(() => { const state = read(); state.sound = sound; persist(state); });
});
$('#owner-login').addEventListener('click', async () => { if (cloud) { await cloud.login(); void flush(); } else await loadCloud(); });
window.addEventListener('storage', event => { if (event.key === STORAGE) void tick(); });
document.addEventListener('visibilitychange', () => void tick());
window.addEventListener('focus', () => void tick());
async function loadCloud() {
  try {
    const { connectCloud } = await import('./cloud.js');
    cloud = connectCloud({ onData(data) { cloudData = data; renderHistory(); void flush(); }, onStatus(text, status) { cloudText = text; cloudStatus = status; renderStatus(); } });
  } catch { cloudText = 'Calendar unavailable. Your timer still works. Reconnect to retry saving.'; renderStatus(); }
}
read(); renderTimer(memory.timer); renderHistory();
void tick(); setInterval(() => void tick(), 500);
void loadCloud();
