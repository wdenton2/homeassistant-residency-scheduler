# Residency Scheduler

Plan shifts by tapping dates, review a week or month of changes, and send confirmed shifts through Home Assistant’s existing Google Calendar integration.

## Install in Home Assistant

1. Go to **Settings → Apps → Install app** and open **Repositories** from the menu.
2. Add this repository.

   ```text
   https://github.com/wdenton2/homeassistant-residency-scheduler
   ```

3. Select **Residency Scheduler**, choose **Install**, then **Start** and **Open web UI**. The first run starts with an empty schedule. Publishing is off by default.
4. Review the [calendar setup and safeguards](residency_scheduler/DOCS.md) before enabling calendar changes.

## Try the offline demo

Run `node residency_scheduler/bundle.js` with Node.js 24 or newer and open **Residency-Scheduler-Demo.html** in a recent browser. The demo includes sample shifts and a simulated calendar. No server, credentials or network connection are needed. Changes stay in this browser if it supports storage for local files.

## Plan shifts

Tap any editable date to cycle through Day, Call, Night, 24-hour and Off. This also works for confirmed shifts. Each tap updates your plan immediately and leaves the calendar untouched until you confirm. Each shift fills the circle with its preset color. The selected day has a short line underneath, and a red mark identifies today. Check the selected date’s details for its hours, location and draft or calendar status.

- **Month** opens by default. Tap the month heading to jump to a different month.
- **Week** shows all seven days on an hourly grid. The red line marks the current time. Tap either portion of an overnight block to edit the shift on its starting date. Tap an empty slot to choose a shift or a date in the header to cycle through presets.
- **Shifts** is where you add and remove presets, choose colors, and set hours and locations.
- **Light**, **Dark** and **Auto** control the appearance. Auto follows your device. The browser remembers the choice when local storage is available.

## Send a week or month

1. Tap dates to assign or change shifts. For custom hours or a location, choose **Edit** and then **Save draft** or **Save edit**. On a confirmed date, **Off** queues a removal. Cycling back to the original shift cancels the change and restores its original hours and location.
2. Choose **Month** or **Week** and navigate to the period you want. **Review changes** includes drafts, updates and removals starting in that calendar month or Sunday–Saturday week. Dates from adjacent months in the month grid and overnight continuations from the previous week are excluded.
3. Check the destination, dates, times and locations. Updates show the old and new details. Each removal appears in red with the original shift details. The footer shows how many removals are included. Confirm once for all listed changes. The standalone demo simulates the entire operation. Canceling keeps your changes for later.

The scheduler checks each date in order. If a check fails, it stops and tells you which date to inspect. Completed changes stay in place. Later dates remain pending. The scheduler never retries a calendar write automatically.

## Send or discard one change

The selected date shows **Add to calendar** for a draft, **Update** for a changed shift or **Remove** for a confirmed date cycled to Off. Use that button to review and confirm only that date. Other changes stay pending.

**Undo** reverses the most recent tap. Under **Edit**, choose **Discard edit** or **Keep shift** to cancel a pending change. You can also update or remove a single shift from the editor.

The three-dot menu lets you discard visible unsent changes or reset the demo. Undo and Redo apply to local changes until a calendar operation. They never modify calendar events.

## Sample shifts

| Preset | Starts | Ends | Typical duration |
| --- | --- | --- | --- |
| Day | 7 AM | 5 PM | 10 hours |
| Call | 7 AM | 9 PM | 14 hours |
| Night | 7 PM | 7 AM next day | 12 hours |
| 24-hour | 7 AM | 24 hours later | 24 hours |

Locations start blank. Preset changes update linked drafts. Custom hours and locations for one date stay separate. Removing a preset asks before clearing its drafts and pending edits, including custom ones. Shifts already saved to the calendar keep their details.

The default time zone is America/New_York. Earlier end times roll into the next day. Equal start and end times mean exactly 24 elapsed hours, so the displayed end time can differ by an hour across daylight-saving transitions. Skipped and repeated clock readings require a different time. Totals count shifts by start date.

## Home Assistant

The [Home Assistant setup notes](residency_scheduler/DOCS.md) cover installation and verification. The app uses Home Assistant's existing Google Calendar integration. No separate Google connection is required. Live calendar changes start disabled. The standalone demo never migrates into the live schedule.

Each event has two description lines. The first is always `Created by Residency Scheduler`. The second starts with `Reference: ` followed by a random per-event identifier. Use the first line for automations. The scheduler requires a local record, the exact event UID and the reference before it can remove a shift.

An update creates and verifies the new shift before removing the verified old shift. These operations are separate. On a partial failure the app locks the date to prevent repeated writes. Check Google Calendar for a possible duplicate or missing event. External edits and events from other sources are never imported.

## Rebuild and test

Node.js 24 or later is sufficient. From the extracted project folder run

```sh
node residency_scheduler/bundle.js
node tests/demo-runner.js Residency-Scheduler-Demo.html
node --test tests/scheduler.test.js
```

The local runner exercises the actual standalone script with simulated browser controls. The tests cover theme switching, contrast, date boundaries, full-month sends and interrupted updates. They simulate Home Assistant REST and WebSocket responses, including changes made outside the scheduler. They do not require network access. Browser rendering, the container build and live add, replace and remove operations still need verification on the target system.

## Source

- `residency_scheduler/web/` contains the interface and the offline and ingress storage adapters.
- `residency_scheduler/model.js` handles shift selection, time zones and validation.
- `residency_scheduler/calendar.js` verifies calendar ownership and handles Home Assistant requests.
- `residency_scheduler/store.js` stores drafts, private event identifiers and pending operations in SQLite.
- `tests/` contains the demo runner and automated tests.

