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

export function manualRound(now, id) {
  return { id, date: dateKey(now), completedAt: now, cycleCompletedAt: now, workMinutes: 45, manual: true };
}

export function completedRound(session) {
  try { calendarPatch({}, session); } catch { return false; }
  return Number.isFinite(session.cycleCompletedAt) && (session.manual === true
    ? session.cycleCompletedAt === session.completedAt
    : session.cycleCompletedAt >= session.completedAt + BREAK);
}

// Timed rounds require a full 45 + 15 minutes; manual entries record external sprints.
export function roundPatch(current, session) {
  if (!completedRound(session)) throw new Error('Round is not complete');
  const patch = calendarPatch(current, session);
  if (!patch || session.manual === true) return patch;
  return { ...patch, pomodoroState: {
    revision: (Number.isSafeInteger(current.pomodoroState?.revision) ? current.pomodoroState.revision : 0) + 1,
    timer: { phase: 'break', status: 'complete', remaining: 0, deadline: null, id: session.id, workCompletedAt: session.completedAt },
    sound: true,
  } };
}
