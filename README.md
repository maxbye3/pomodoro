# Little Focus

A minimal Flat UI Pomodoro timer at [maxbye.co/pomodoro/](https://maxbye.co/pomodoro/): the timer, Start/Pause/Resume, Reset and +1 sprint.

“+1 sprint” records an externally completed sprint for today: one tomato, 45 focus minutes and one cycle. It leaves the local timer and last saved cloud timer unchanged. Manual entries use the same durable offline queue and idempotent saves as timed rounds. If signed out, the first click signs in; click again to add the sprint.

## Timing and alerts

- Focus for 45 minutes as the teal color drains, then automatically take a 15-minute break as it fills. Start the next focus manually.
- Absolute wall-clock deadlines keep elapsed time correct through screen lock, background tabs, suspended callbacks and reload. Closing the screen does not pause the clock. Reopening catches up the current round, without creating additional rounds for time away.
- Start unlocks audio and schedules a gentle seven-second synthesized gong at the work deadline using the audio clock. A short double vibration is attempted when the 45-minute work period ends. Pause and Reset cancel a scheduled gong; Resume reschedules it from the new deadline. A handled work alert is remembered to prevent repeats on reload.
- Mobile OS restrictions still apply. A browser may suspend audio or JavaScript with the screen locked; the pending gong catches up when the page can resume. Vibration depends on hardware and browser support, and may be rejected while hidden. This static website cannot guarantee a native lock-screen alarm. See [MDN audio interruption](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state) and [Vibration API support](https://developer.mozilla.org/en-US/docs/Web/API/Vibration_API).

## Save completed rounds to Firebase

**One Firebase write after the entire 45 + 15 minute round, or for each manually added sprint.** Opening, signing in, starting, ticking, pausing, resuming, resetting and finishing the work portion do not write to Firebase. There is no periodic Firebase polling or calendar listener. Reads happen on owner sign-in/reconnection and when confirming a completed-round transaction.

The active timer and pending completed rounds live in browser storage `little-focus-rounds-v3`. This enables screen-lock and reload recovery without cloud writes during a round. Active timers are local to this browser; completed history is shared through Firebase and the calendar. The v1 recovery record is left intact. On upgrade, a valid existing cloud timer or old local timer can be restored once when no v3 timer exists, without writing an initialization record.

At the end of the break, a transaction saves one tomato, 45 focus minutes and one completed cycle to Firebase project `maxbye-b0852`, document `calendar/calendar`. It also records the completed timer as the last saved cloud state. Existing calendar stamps, practice counts, capsules and sessions are preserved. Unique session IDs make reconnects and retries idempotent. An earlier version's already-credited 45-minute work session is not counted again when its break finishes.

```
pomodoroSessions.<UUID> = { id, date, completedAt, workMinutes: 45, cycleCompletedAt }
stamps.pomodoro.<YYYY-MM-DD> = true
dailyCounts.<YYYY-MM-DD>.pomodoroMinutes = total focus minutes from saved rounds
dailyCounts.<YYYY-MM-DD>.pomodoroCycles = total completed rounds
pomodoroState = { revision, timer: <last completed round>, sound: true }
```

The day is the local date on which work finished. One complete round adds 0.75 focus hours and one full cycle (one hour including rest). An abandoned partial round is not saved. Previously confirmed history is never removed by Reset.

**Sign in to start** uses the verified owner `maxbye@gmail.com`; the same Firebase account is shared with `/cal/` and `/japanese/`. The signed-out page cannot read private history. If offline or denied, completed rounds remain locally queued until a successful server-confirmed save. Reconnecting to the network or returning to the page retries; Start/Pause also reconnects an interrupted owner session. No save is reported as successful from local storage alone.

## Run and verify

`npm start` serves http://localhost:4173. `npm test` verifies clock transitions, color, complete-round validation, idempotent counts, gong scheduling/cancellation and interrupted-audio recovery. Install Playwright and run `node tests/browser.cjs`, or set `PLAYWRIGHT_MODULE` to an existing installation. Browser tests use a simulated Firebase SDK to count actual transaction writes: zero writes through work/break/countdown and controls, exactly one at round completion, with reload/screen-suspension catch-up, vibration calls, offline recovery, failures and the minimal UI. Tests do not write private production data; actual owner permissions require owner sign-in. Physical lock-screen behavior requires testing on the target phone.

## Publish

Source: `maxbye3/pomodoro`. After pushing main, run **Deploy game** in `maxbye3/max-game`, whose GitHub Pages build packages this repo under `/pomodoro/` on the shared domain. Do not assign this repo the root `maxbye.co` custom domain.

Lato fonts use `assets/LATO-OFL.txt`; Flat UI's MIT license is in `assets/FONT-LICENSE`.
