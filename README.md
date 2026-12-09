# Little Focus

A Flat UI Pomodoro timer for [maxbye.co/pomodoro/](https://maxbye.co/pomodoro/). Matches Little List’s Lato type, teal/navy palette and flat cards. Static HTML, CSS and JavaScript; no build step.

- 45 minutes of focus drains and fades the teal panel. The following 15-minute break automatically fills it back up. Start the next focus manually.
- The page shows only the timer, Start focus and Reset. Start also handles pause/resume and Firebase sign-in or reconnection. A gentle chime follows the saved preference. Reset never removes previously earned tomatoes.
- Absolute deadlines survive background tabs, sleep and reload. The same Firebase timer is restored on every signed-in device. Closing the page does not pause it. Elapsed time can complete the current cycle, but never creates extra cycles.
- One completed work session earns one tomato and 0.75 focus hours. A full work + break cycle increments the full cycle count. Break time is excluded from focus hours. Sessions belong to the local date on which the work finished, including a break that crosses midnight.

## Firebase is authoritative

Uses Firebase project `maxbye-b0852`, the verified owner `maxbye@gmail.com`, and document `calendar/calendar`. On the same domain, Firebase remembers the account used by `/cal/` and `/japanese/`. Use **Sign in to start** when needed. Signed-out pages cannot read private history or start an unsaved timer. Existing calendar owner rules apply; no new public write access is needed.

Start, pause, resume and reset save automatically in server-confirmed transactions. Firebase snapshots update other devices. Revisions prevent a stale device from silently overwriting a newer timer. Work and break transitions update the timer, session records, tomato stamps and hour totals in the same transaction. Session IDs prevent duplicate credit when multiple devices observe the same deadline.

Offline, the last confirmed timer continues visually from its saved deadline. Start/pause/reset/preferences wait for a connection. Completed time appears in saved totals after reconnection and server confirmation. Rejected writes preserve the confirmed timer and display an error; **Reconnect** retries. No action reports a successful save from browser storage.

On the first owner load, if Firebase has no `pomodoroState`, a valid timer and sound preference from the previous browser version migrate once. Previously queued tomatoes are recovered with their original session IDs. An existing Firebase timer always takes precedence over stale local state. New timer progress is not written to localStorage. Old browser records remain available for recovery; confirmed queue entries are pruned, and a local migration marker prevents repeatedly importing an old timer.

Writes merge these fields, preserving other practice stamps, counts and capsules:

```
pomodoroState = { revision, timer: { phase, status, remaining, deadline, id, workCompletedAt }, sound }
pomodoroSessions.<session UUID> = { id, date, completedAt, workMinutes: 45, cycleCompletedAt? }
stamps.pomodoro.<YYYY-MM-DD> = true
dailyCounts.<YYYY-MM-DD>.pomodoroMinutes = total completed focus minutes
dailyCounts.<YYYY-MM-DD>.pomodoroCycles = total completed work + break cycles
```

The calendar’s month and week views show a tomato and focus-hour counter. Full cycle counts are attributed to the work-completion day. No database write is needed every second: countdowns derive from the saved absolute deadline.

## Run and verify

`npm start` serves http://localhost:4173. `npm test` tests deadlines, transitions, pause/resume, midnight attribution, color levels, atomic calendar updates and stale-device revision conflicts. Browser tests exercise a shared simulated Firebase database across independent device contexts: install Playwright, then run `node tests/browser.cjs` (optionally set `PLAYWRIGHT_MODULE` to an existing installation). They cover reloads without browser storage, preference sync, owner-only access, offline recovery, rejected writes and one-time legacy migration. They never write production calendar data. Actual production owner permissions require a signed-in check.

## GitHub Pages

Source lives in `maxbye3/pomodoro`. The `maxbye3/max-game` **Deploy game** workflow checks out this repo and packages its static files under `/pomodoro/` on the shared GitHub Pages domain. Push `main` here, then run **Deploy game** in `max-game` to republish. Do not assign this repo the root `maxbye.co` custom domain.

Fonts: Lato, from the existing Flat UI preview. See `assets/LATO-OFL.txt`. Flat UI’s MIT license is included in `assets/FONT-LICENSE`.
