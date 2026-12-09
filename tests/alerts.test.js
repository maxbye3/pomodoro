import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlerts } from '../alerts.js';
import { freshTimer, toggle, WORK } from '../timer.js';
function fixture() {
  let context, now = 0, vibrateAllowed = true;
  const voices = [], vibrations = [], events = [];
  const parameter = () => ({setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}});
  const environment = {
    CustomEvent: class { constructor(type, options) { this.type=type;this.detail=options.detail; } },
    dispatchEvent(event) { events.push(event); },
    document: { visibilityState: 'visible' },
    navigator: { vibrate(pattern) { vibrations.push(pattern);return vibrateAllowed; } },
    AudioContext: class {
      constructor() { context=this;this.currentTime=0;this.state='suspended';this.destination={}; }
      async resume() { this.state='running'; }
      createGain() { return {gain:parameter(),connect(){}}; }
      createOscillator() { const voice={frequency:parameter(),connect(){},start(at){this.at=at;},stop(at){this.stopAt=at;this.stops=(this.stops||0)+1;}};voices.push(voice);return voice; }
    },
  };
  return { alerts:createAlerts({environment,now:()=>now}),environment,voices,vibrations,events,get context(){return context;},setNow(value){now=value;},vibrateAllowed(value){vibrateAllowed=value;} };
}
test('gong is scheduled for the absolute 45-minute deadline, without waiting for UI ticks', async () => {
  const app=fixture(); await app.alerts.unlock();
  app.alerts.schedule(toggle(freshTimer(),0,'gong'));
  assert.equal(app.voices.length,6);
  for(const voice of app.voices)assert.equal(voice.at,WORK/1000);
  app.setNow(WORK);app.context.currentTime=WORK/1000;
  app.alerts.notifyWork({id:'gong'});
  assert.equal(app.voices.length,6,'the already scheduled gong is not played twice');
  assert.deepEqual(app.vibrations,[[100,80,100]]);
});
test('pause/reset cancels the scheduled gong; resume schedules the new deadline', async () => {
  const app=fixture();await app.alerts.unlock();
  const running=toggle(freshTimer(),0,'pause');app.alerts.schedule(running);
  app.setNow(60000);app.context.currentTime=60;
  const paused=toggle(running,60000);app.alerts.schedule(paused);
  assert.ok(app.voices.every(voice=>voice.stops===2));
  app.setNow(120000);app.context.currentTime=120;
  app.alerts.schedule(toggle(paused,120000));
  assert.equal(app.voices.at(-1).at,2760);
  app.alerts.cancel();assert.ok(app.voices.every(voice=>voice.stops===2));
});
test('an OS-interrupted audio context catches up without leaving the old alarm scheduled', async () => {
  const app=fixture();await app.alerts.unlock();app.alerts.schedule(toggle(freshTimer(),0,'sleep'));
  app.context.state='interrupted';app.context.currentTime=100;app.setNow(WORK);
  app.environment.document.visibilityState='hidden';app.vibrateAllowed(false);
  app.alerts.notifyWork({id:'sleep'});await Promise.resolve();await Promise.resolve();
  assert.ok(app.voices.slice(0,6).every(voice=>voice.stops===2));
  assert.equal(app.voices.length,12);
  app.environment.document.visibilityState='visible';app.vibrateAllowed(true);
  await app.alerts.unlock();assert.equal(app.vibrations.length,2);
});
test('unsupported vibration and audio do not break timer alerts', async () => {
  const alerts=createAlerts({environment:{}});
  await alerts.unlock();alerts.schedule(toggle(freshTimer(),0,'unsupported'));alerts.notifyWork({id:'unsupported'});alerts.cancel();
});
