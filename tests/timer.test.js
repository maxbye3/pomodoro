import test from 'node:test';
import assert from 'node:assert/strict';
import { WORK, BREAK, freshTimer, validTimer, toggle, advance, remainingTime, colorLevel, calendarPatch, dateKey, timerPatch } from '../timer.js';
const start = new Date(2026, 11, 8, 12).getTime();
const running = () => toggle(freshTimer(), start, 'session-1');
const session = { id: 'session-1', completedAt: start + WORK, date: dateKey(start + WORK), workMinutes: 45 };
test('45 minutes of work transition automatically into 15 minutes of break', () => {
  let { timer, events } = advance(running(), start + WORK);
  assert.equal(timer.phase, 'break'); assert.equal(timer.deadline, start + WORK + BREAK);
  assert.equal(events.length, 1); assert.equal(events[0].type, 'work');
  ({ timer, events } = advance(timer, start + WORK + BREAK));
  assert.equal(timer.status, 'complete'); assert.equal(events[0].type, 'cycle');
  assert.equal(advance(timer, start + 10 * WORK).events.length, 0);
});
test('color drains during work and refills during break', () => {
  assert.equal(colorLevel(running(), start), 1); assert.equal(colorLevel(running(), start + WORK / 2), .5);
  const { timer } = advance(running(), start + WORK);
  assert.equal(colorLevel(timer, start + WORK), 0); assert.equal(colorLevel(timer, start + WORK + BREAK / 2), .5);
  assert.equal(colorLevel(timer, start + WORK + BREAK), 1);
});
test('pause and resume preserve remaining work without counting paused time', () => {
  const paused = toggle(running(), start + 10 * 60000);
  assert.equal(paused.remaining, 35 * 60000); assert.equal(advance(paused, start + 24 * WORK).events.length, 0);
  const resumed = toggle(paused, start + 20 * 60000);
  assert.equal(remainingTime(resumed, start + 30 * 60000), 25 * 60000);
  assert.equal(advance(resumed, start + 55 * 60000).events[0].type, 'work');
});
test('reload/sleep reconcile one full cycle, never automatically credit more cycles', () => {
  const restored = JSON.parse(JSON.stringify(running()));
  assert.ok(validTimer(restored));
  const { timer, events } = advance(restored, start + 24 * 60 * 60000);
  assert.deepEqual(events.map(e => e.type), ['work', 'cycle']); assert.equal(timer.status, 'complete');
  assert.equal(events[0].completedAt, start + WORK); assert.equal(events[0].date, dateKey(start + WORK));
});
test('midnight completion is attributed to its actual local completion date', () => {
  const late = new Date(2026, 11, 8, 23, 45).getTime();
  const { events } = advance(toggle(freshTimer(), late, 'late'), late + WORK);
  assert.equal(events[0].date, '2026-12-09');
});
test('transaction patch counts each tomato once and preserves unrelated calendar fields', () => {
  const current = { stamps: { kanji: { '2026-12-08': true } }, dailyCounts: { [session.date]: { kanji: 9, pomodoroMinutes: 90 } }, capsules: { keep: true } };
  const patch = calendarPatch(current, session);
  assert.equal(patch.dailyCounts[session.date].pomodoroMinutes, 135);
  assert.deepEqual(Object.keys(patch.stamps), ['pomodoro']); assert.equal(current.dailyCounts[session.date].kanji, 9);
  assert.equal(patch.capsules, undefined);
  const saved = { ...current, pomodoroSessions: patch.pomodoroSessions, dailyCounts: { [session.date]: { ...current.dailyCounts[session.date], ...patch.dailyCounts[session.date] } } };
  assert.equal(calendarPatch(saved, session), null);
  const cycle = calendarPatch(saved, { ...session, cycleCompletedAt: start + WORK + BREAK });
  assert.equal(cycle.dailyCounts[session.date].pomodoroMinutes, 135); assert.equal(cycle.dailyCounts[session.date].pomodoroCycles, 1);
  assert.equal(calendarPatch({ ...saved, pomodoroSessions: cycle.pomodoroSessions }, { ...session, cycleCompletedAt: start + WORK + BREAK }), null);
});
test('reject invalid persisted timer and session values', () => {
  assert.ok(!validTimer({ ...running(), remaining: -1 })); assert.ok(!validTimer({ ...running(), id: '../bad' }));
  assert.throws(() => calendarPatch({}, { ...session, workMinutes: 10 }));
});

test('Firebase state transition saves the timer, tomato and cycle atomically', () => {
  const initial = timerPatch({}, { revision: 0, action: 'initialize', now: start });
  assert.equal(initial.pomodoroState.revision, 1);
  const started = timerPatch(initial, { revision: 1, action: 'toggle', now: start, id: 'atomic' });
  const finished = timerPatch(started, { revision: 2, action: 'tick', now: start + WORK + BREAK });
  assert.equal(finished.pomodoroState.timer.status, 'complete');
  assert.equal(finished.dailyCounts[dateKey(start)].pomodoroMinutes, 45);
  assert.equal(finished.dailyCounts[dateKey(start)].pomodoroCycles, 1);
  assert.equal(finished.stamps.pomodoro[dateKey(start)], true);
  assert.equal(timerPatch(finished, { revision: 3, action: 'tick', now: start + 10 * WORK }), null);
});

test('stale device actions cannot overwrite a newer Firebase timer', () => {
  const current = { pomodoroState: { timer: running(), sound: false, revision: 7 } };
  assert.throws(() => timerPatch(current, { revision: 6, action: 'reset', now: start }), { code: 'state-conflict' });
  const next = timerPatch(current, { revision: 7, action: 'sound', sound: true, now: start });
  assert.equal(next.pomodoroState.sound, true);assert.equal(next.pomodoroState.revision, 8);
  assert.deepEqual(current.pomodoroState.timer, running());
});

test('reset atomically preserves work earned at the boundary and sound preference', () => {
  const current = { pomodoroState: { timer: running(), sound: false, revision: 1 } };
  const next = timerPatch(current, { revision: 1, action: 'reset', now: start + WORK });
  assert.deepEqual(next.pomodoroState.timer, freshTimer());assert.equal(next.pomodoroState.sound, false);
  assert.equal(next.dailyCounts[dateKey(start)].pomodoroMinutes, 45);
});
