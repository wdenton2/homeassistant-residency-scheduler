# Residency Scheduler for Home Assistant

Version 0.4.0 uses one existing writable Google Calendar entity in Home Assistant. No Google credentials go into the app. Test the offline HTML first. The demo has independent local data.

## Installation and configuration

1. Go to **Settings → Apps → Install app → Repositories**. Add [https://github.com/wdenton2/homeassistant-residency-scheduler](https://github.com/wdenton2/homeassistant-residency-scheduler) and select **Residency Scheduler**. If installing locally, copy this app directory to `/addons/residency_scheduler/` and refresh the app store.
2. Install the app and start it. Choose **Open web UI** or turn on **Show in sidebar**. The schedule begins empty with four sample presets. Drafts stay in the app.
3. Configure the exact calendar entity and time zone. The example below uses a placeholder. Keep publishing off while changing settings.

```yaml
calendar_entity: calendar.example_work
time_zone: America/New_York
publish_enabled: false
```

4. For a future live trial, use a writable disposable Google test calendar already visible in Home Assistant. Confirm the correct destination before setting `publish_enabled` to true and restarting. The integration must allow both creation and deletion.
5. Draft two shifts. Add only one and verify that the other remains a draft. Check the label, reference, time zone, location and next-day end in Google Calendar. Change the saved shift and check that only the replacement remains. Remove it from the scheduler and verify the result. Use a separate manually created event as a control and verify that it remains untouched.
6. Disable saving while switching calendars. Entries for another destination cannot be managed on the new calendar.

## Reviewing multiple days

The sun, moon and Auto buttons choose light, dark or device appearance. This preference stays in the browser. Drafts and pending edits in the add-on belong to the shared schedule in SQLite.

Tap dates in the month or week header to cycle through shifts. The same gesture changes a confirmed shift. Choosing Off queues a removal. Cycling back to the original shift cancels the change. Choose **Edit** for custom times and locations.

**Review changes** lists all additions, updates and removals starting in the displayed month or Sunday–Saturday week. Removals appear in red and the confirmation area shows their count. Confirm once to send the list. To review only the selected date, choose **Add to calendar**, **Update** or **Remove** instead.

The browser checks the full list, then sends each reviewed date through the same single-date route in chronological order. Keep the window open. Each request requires the expected revision, calendar and time zone. A conflict or unverified result stops further requests. Completed changes stay in place. Later dates remain unsent. Review any interrupted date on the calendar before proceeding. No background task resumes a batch.

For a test run, change a confirmed test shift, cycle another to Off, add a draft in the same week and leave one more draft outside it. Confirm the weekly review shows exactly three changes including one removal. Cancel first and verify the calendar has not changed. Then send the reviewed list and check each result, the other draft and the unrelated control event.

## Event identity and changes

The app reads a limited window of events on the configured calendar around the chosen day. The browser never receives unrelated events, Home Assistant tokens or live event identifiers. The first description line is exactly `Created by Residency Scheduler`. A second line contains `Reference: ` and a fresh 128-bit random value as hexadecimal text. Home Assistant automations can compare just the first line.

The Google calendar entity supports creation and deletion. Its create command does not supply a UID. The app saves its reference before sending the create request. It then requires a unique new UID from the calendar listing with matching reference, label, title, times and location. It never takes ownership of an existing event based on a matching label. Events created by older versions without both a reference and a verified UID stay read-only.

For every update, the app checks the original, creates and verifies a replacement, then checks both events again immediately before asking Home Assistant to remove the original by the stored UID. Single-date and batch removals follow the same ownership checks. An explicit removal marker in the plan only stages the request. It never grants ownership or identifies the calendar event to delete. Missing identifiers, conflicting copies, changed details and recurring events block deletion. The only calendar write paths are `calendar.create_event` and the Home Assistant WebSocket command `calendar/event/delete`.

## Limits and recovery

- Replacement is a sequence of operations. A new event can briefly coexist with the old one and calendar automations can observe both. Home Assistant does not provide an atomic compare-and-delete call. Avoid simultaneous edits in Google Calendar. Checks rely on the current listing reported by Home Assistant.
- If a request is interrupted or the outcome cannot be verified, the date becomes read-only. Check the calendar manually for a missing event or duplicate. No write is automatically retried. The app cannot infer that an unrelated event is a shift or detect arbitrary conflicts.
- Submission history is not a live calendar feed. A manual edit in Google may leave the displayed copy out of date. The scheduler checks for changes when asked to replace or remove a shift.
- Preserve `/data/scheduler.sqlite` in backups. The app stores its ownership records and pending work there. Removing the database loses proof of ownership. Restoring an older backup can lose newer records. Never erase the database to force a retry.
- All authorized users of this installation share one schedule. The app accepts ingress requests from the Supervisor with a signed-in user ID. The sidebar is admin-only. The app publishes no port. Home Assistant grants broad Core API access to the server through its Supervisor token. Do not expose this port outside ingress.

## References

- [Google Calendar integration](https://www.home-assistant.io/integrations/google/)
- [Calendar entity methods and UIDs](https://contributors.home-assistant.io/core/entities/calendar/)
- [Google calendar implementation](https://github.com/home-assistant/core/blob/dev/homeassistant/components/google/calendar.py)
- [Calendar WebSocket commands](https://github.com/home-assistant/core/blob/dev/homeassistant/components/calendar/__init__.py)
- [Supervisor proxy](https://contributors.home-assistant.io/apps/guides/communication/)

