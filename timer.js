export const WORK = 45 * 60 * 1000;
export const BREAK = 15 * 60 * 1000;
export const dateKey = timestamp => {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const freshTimer = () => ({ phase: 'work', status: 'ready', remaining: WORK, deadline: null, id: null, workCompletedAt: null });
export function validTimer(value) {
  return value && ['work', 'break'].includes(value.phase) && ['ready', 'running', 'paused', 'complete'].includes(value.status)
    && Number.isFinite(value.remaining) && value.remaining >= 0 && value.remaining <= (value.phase === 'work' ? WORK : BREAK)
    && (value.status !== 'running' || Number.isFinite(value.deadline))
    && (value.phase !== 'break' || Number.isFinite(value.workCompletedAt))
    && (value.status === 'ready' || typeof value.id === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(value.id));
}
export function remainingTime(timer, now) {
  return timer.status === 'running' ? Math.max(0, timer.deadline - now) : timer.remaining;
}
// Deadlines, rather than interval counts, keep background tabs and reloads accurate.
// A cycle stops after its break: time away never invents extra work sessions.
export function advance(timer, now) {
  let next = { ...timer };
  const events = [];
  if (next.status !== 'running') return { timer: next, events };
  if (now >= next.deadline && next.phase === 'work') {
    events.push({ type: 'work', id: next.id, completedAt: next.deadline, date: dateKey(next.deadline), workMinutes: 45 });
    next = { ...next, phase: 'break', remaining: BREAK, workCompletedAt: next.deadline, deadline: next.deadline + BREAK };
  }
  if (now >= next.deadline && next.phase === 'break') {
    events.push({ type: 'cycle', id: next.id, cycleCompletedAt: next.deadline, completedAt: next.workCompletedAt, date: dateKey(next.workCompletedAt), workMinutes: 45 });
    next = { ...next, status: 'complete', remaining: 0, deadline: null };
  }
  return { timer: next, events };
}
export function toggle(timer, now, id) {
  if (timer.status === 'running') return { ...timer, status: 'paused', remaining: remainingTime(timer, now), deadline: null };
  if (timer.status === 'paused') return { ...timer, status: 'running', deadline: now + timer.remaining };
  return { ...freshTimer(), status: 'running', id, deadline: now + WORK };
}
export function colorLevel(timer, now) {
  const remaining = remainingTime(timer, now);
  const level = timer.phase === 'work' ? remaining / WORK : 1 - remaining / BREAK;
  return Math.min(1, Math.max(0, level));
}
export function calendarPatch(current, session) {
  if (!session || !/^[a-zA-Z0-9-]{1,100}$/.test(session.id) || session.workMinutes !== 45
    || !/^\d{4}-\d{2}-\d{2}$/.test(session.date) || !Number.isFinite(session.completedAt)) throw new Error('Invalid session');
  const existing = current.pomodoroSessions?.[session.id];
  const addWork = !existing;
  const addCycle = Number.isFinite(session.cycleCompletedAt) && !existing?.cycleCompletedAt;
  if (!addWork && !addCycle) return null;
  const saved = { ...(existing || session), ...(addCycle ? { cycleCompletedAt: session.cycleCompletedAt } : {}) };
  const day = saved.date;
  const counts = current.dailyCounts?.[day] || {};
  const count = key => Number.isSafeInteger(counts[key]) && counts[key] >= 0 ? counts[key] : 0;
  return {
    pomodoroSessions: { [session.id]: saved },
    stamps: { pomodoro: { [day]: true } },
    dailyCounts: { [day]: {
      pomodoroMinutes: count('pomodoroMinutes') + (addWork ? 45 : 0),
      pomodoroCycles: count('pomodoroCycles') + (addCycle ? 1 : 0),
    } },
  };
}

export function validCloudState(value) {
  return value && Number.isSafeInteger(value.revision) && value.revision > 0
    && validTimer(value.timer) && typeof value.sound === 'boolean';
}

// The timer transition and any earned tomato are one atomic Firestore write.
// A stale device must reload the current revision before changing the timer.
export function timerPatch(current, { revision, action, now, id, sound, initial }) {
  const saved = current.pomodoroState;
  if (saved && !validCloudState(saved)) throw new Error('Invalid saved timer');
  if ((saved?.revision || 0) !== revision) {
    throw Object.assign(new Error('Timer changed on another device'), { code: 'state-conflict' });
  }
  const previous = saved || { timer: validTimer(initial?.timer) ? initial.timer : freshTimer(), sound: initial?.sound !== false };
  const { timer, events } = advance(previous.timer, now);
  const next = { timer, sound: previous.sound };
  if (action === 'toggle') next.timer = toggle(timer, now, id);
  else if (action === 'reset') next.timer = freshTimer();
  else if (action === 'sound') next.sound = sound === true;
  else if (action !== 'initialize' && action !== 'tick') throw new Error('Invalid timer action');
  if (!validTimer(next.timer)) throw new Error('Invalid timer');
  if (action === 'tick' && !events.length) return null;
  const sessions = {};
  for (const { type, ...event } of events) sessions[event.id] = { ...sessions[event.id], ...event };
  const session = Object.values(sessions)[0];
  return { ...(session ? calendarPatch(current, session) : {}), pomodoroState: { ...next, revision: revision + 1 } };
}
