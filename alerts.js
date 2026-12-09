// Audio is scheduled on the audio clock, so a throttled UI interval is not the alarm clock.
// Mobile operating systems can still suspend web audio/vibration while the screen is locked.
export function createAlerts({ environment = globalThis, now = () => Date.now() } = {}) {
  let context, planned, pending, signature, pendingVibration = false;
  const vibration = [100, 80, 100];
  function gong(at) {
    const voices = [];
    for (const [frequency, amplitude] of [[196,.16],[197.1,.08],[291.2,.07],[397.5,.045],[559.4,.025],[784.9,.015]]) {
      const oscillator = context.createOscillator(), gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency * 1.012, at);
      oscillator.frequency.exponentialRampToValueAtTime(frequency, at + .6);
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(amplitude, at + .018);
      gain.gain.exponentialRampToValueAtTime(.0001, at + 6.5);
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.start(at); oscillator.stop(at + 7);
      voices.push({ oscillator, gain });
    }
    environment.dispatchEvent?.(new environment.CustomEvent('pomodoro:gong-scheduled', { detail: { at, voices: voices.length } }));
    return voices;
  }
  function stop(plan) {
    for (const { oscillator } of plan?.voices || []) { try { oscillator.stop(); } catch { /* An ended voice needs no cancellation. */ } }
  }
  function playPending() {
    if (!pending || !context || context.state !== 'running') return;
    gong(context.currentTime + .02); pending = undefined;
  }
  async function unlock() {
    try {
      if (pendingVibration && environment.document?.visibilityState !== 'hidden') {
        pendingVibration = environment.navigator?.vibrate?.(vibration) === false;
      }
      const Audio = environment.AudioContext || environment.webkitAudioContext;
      if (!Audio) return;
      context ||= new Audio();
      if (context.state !== 'running') await context.resume();
      playPending();
    } catch { /* The next user gesture can retry an OS-interrupted audio context. */ }
  }
  function schedule(timer) {
    if (timer.phase !== 'work' || timer.status !== 'running') {
      if (planned && context.currentTime < planned.at) stop(planned);
      planned = undefined; signature = undefined; return;
    }
    const next = `${timer.id}:${timer.deadline}`;
    if (!context || signature === next || timer.deadline <= now()) return;
    stop(planned);
    const at = context.currentTime + (timer.deadline - now()) / 1000;
    planned = { id: timer.id, at, voices: gong(at) }; signature = next;
  }
  function notifyWork(event) {
    try { pendingVibration = environment.navigator?.vibrate?.(vibration) === false; } catch { /* Hardware/browser support varies. */ }
    const alreadyPlayed = planned?.id === event.id && context?.state === 'running' && context.currentTime >= planned.at;
    if (!alreadyPlayed) {
      stop(planned); pending = event.id; playPending();
      if (pending && context) void unlock();
    }
    planned = undefined; signature = undefined;
    environment.dispatchEvent?.(new environment.CustomEvent('pomodoro:work-alert', { detail: { id: event.id } }));
  }
  function cancel() {
    stop(planned); planned = undefined; signature = undefined; pending = undefined; pendingVibration = false;
    try { environment.navigator?.vibrate?.(0); } catch { /* Optional hardware. */ }
  }
  return { unlock, schedule, notifyWork, cancel };
}
