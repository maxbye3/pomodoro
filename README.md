# Little Focus

A Flat UI Pomodoro timer for [maxbye.co/pomodoro/](https://maxbye.co/pomodoro/). Matches Little List’s Lato type, teal/navy palette and flat cards. Static HTML, CSS and JavaScript; no build step.

- 45 minutes of focus drains and fades the teal panel. The following 15-minute break automatically fills it back up. Start the next focus manually.
- Pause/resume, reset and an optional gentle chime. Reset never removes previously earned tomatoes.
- Absolute deadlines survive background tabs, sleep and reload. One timer is shared between tabs on this browser. Closing the page does not pause it. Elapsed time can complete the current cycle, but never creates extra cycles.
- One completed work session earns one tomato and 0.75 focus hours. A full work + break cycle increments the full cycle count. Break time is excluded from focus hours. Sessions belong to the local date on which the work finished, including a break that crosses midnight.

## Calendar and sign-in

Uses the existing Firebase project `maxbye-b0852`, owner `maxbye@gmail.com`, and document `calendar/calendar`. On the same domain, Firebase remembers the account used by `/cal/` and `/japanese/`. Otherwise use **I am max · Sign in**. The existing calendar owner rules apply; no new public write access is needed.

Completed sessions wait in `little-focus-v1` browser storage until the owner is signed in and a server-confirmed transaction succeeds. Pending tomatoes are explicitly labelled and excluded from saved calendar totals. Failed writes retain the queue. Retry with **Reconnect**, or reconnect to the network. Private calendar history is only loaded for the verified owner. Browser storage holds only this browser’s current timer, preferences and pending sessions; confirmed calendar history is not copied there.

Writes merge these fields, preserving other practice stamps, counts and capsules:

```
pomodoroSessions.<session UUID> = { id, date, completedAt, workMinutes: 45, cycleCompletedAt? }
stamps.pomodoro.<YYYY-MM-DD> = true
dailyCounts.<YYYY-MM-DD>.pomodoroMinutes = total completed focus minutes
dailyCounts.<YYYY-MM-DD>.pomodoroCycles = total completed work + break cycles
```

Session IDs make work and break completion retries idempotent across tabs and devices. The calendar’s month and week views show a tomato and focus-hour counter. Full cycle counts are attributed to the work-completion day.

## Run and verify

`npm start` serves http://localhost:4173. `npm test` tests deadlines, transitions, pause/resume, midnight attribution, color levels and idempotent calendar patches. Browser tests use a simulated Firebase SDK and never write production calendar data: install Playwright, then run `node tests/browser.cjs` (optionally set `PLAYWRIGHT_MODULE` to an existing installation). Production owner permissions still require a signed-in check.

## GitHub Pages

Source lives in `maxbye3/pomodoro`. The `maxbye3/max-game` **Deploy game** workflow checks out this repo and packages its static files under `/pomodoro/` on the shared GitHub Pages domain. Push `main` here, then run **Deploy game** in `max-game` to republish. Do not assign this repo the root `maxbye.co` custom domain.

Fonts: Lato, from the existing Flat UI preview. See `assets/LATO-OFL.txt`. Flat UI’s MIT license is included in `assets/FONT-LICENSE`.
