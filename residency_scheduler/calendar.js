'use strict';
const { randomBytes } = require('node:crypto');
const Model = require('./model');
const CORE = 'http://supervisor/core/api/';
const SOCKET = 'ws://supervisor/core/websocket';
const TARGET = /^calendar\.[a-z0-9][a-z0-9_]*$/;
const UID = /^[a-zA-Z0-9._@+-]{5,512}$/;
const REF = /^[a-f0-9]{32}$/;
const iso = (ms) => new Date(ms).toISOString();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function settingsFor(options, token) {
  const zone = options.time_zone || Model.DEFAULT_ZONE;
  Model.today(zone);
  const target = (options.calendar_entity || '').trim();
  if (target && !TARGET.test(target)) throw new Error('Configure exactly one calendar entity.');
  return Object.freeze({
    demo: false,
    zone,
    target,
    enabled: Boolean(options.publish_enabled === true && token && target),
  });
}
function owns(row, target) {
  return Boolean(
    row &&
    row.target === target &&
    typeof row.uid === 'string' &&
    UID.test(row.uid) &&
    typeof row.ref === 'string' &&
    REF.test(row.ref) &&
    row.description === Model.description(row.ref)
  );
}
function timestamp(field) {
  const value = typeof field === 'string' ? field : field?.dateTime;
  if (typeof value !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
  return Date.parse(value);
}
function hasRef(event, row) {
  return typeof event.description === 'string' && event.description.includes(row.ref);
}
function matches(event, row) {
  return (
    typeof event.uid === 'string' &&
    UID.test(event.uid) &&
    (!row.uid || row.uid === event.uid) &&
    event.summary === row.preset.name &&
    event.description?.replaceAll('\r\n', '\n') === row.description &&
    (event.location ?? '') === row.preset.location &&
    timestamp(event.start) === row.start &&
    timestamp(event.end) === row.end &&
    (event.status == null || event.status === 'confirmed') &&
    !event.rrule &&
    !event.recurrence &&
    !event.recurrence_id &&
    !event.recurring_event_id &&
    !event.recurrence_range &&
    !event.recurringEventId
  );
}
// A label, reference or time match alone is never an authorization to delete.
// Reject copies, recurrence, changed data and duplicate identifiers.
function verify(events, row) {
  const possible = events.filter((e) => hasRef(e, row) || (row.uid && e.uid === row.uid));
  if (
    possible.length !== 1 ||
    !matches(possible[0], row) ||
    events.filter((e) => e.uid === possible[0].uid).length !== 1
  )
    throw new Problem(409, 'The shift is missing, changed or ambiguous. Check Google Calendar.');
  return possible[0].uid;
}

// This is the only WebSocket command that can change calendar state. Establish
// the authenticated socket before the final read, then use the recorded UID.
function deleteVerified(token, target, old, check, Socket) {
  if (!owns(old, target)) throw new Error('Unverified calendar record.');
  return new Promise((resolve, reject) => {
    const ws = new Socket(SOCKET);
    let phase = 'auth_required',
      done = false;
    const timer = setTimeout(() => finish(false), 18000);
    function finish(ok) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      if (ok) resolve();
      else reject(new Error('Home Assistant could not confirm the removal.'));
    }
    ws.addEventListener('error', () => finish(false));
    ws.addEventListener('close', () => finish(false));
    ws.addEventListener('message', async ({ data }) => {
      try {
        if (done) return;
        const message = JSON.parse(data);
        if (phase === 'auth_required' && message.type === 'auth_required') {
          phase = 'auth_ok';
          ws.send(JSON.stringify({ type: 'auth', access_token: token }));
        } else if (phase === 'auth_ok' && message.type === 'auth_ok') {
          phase = 'checking';
          await check();
          if (done || phase !== 'checking') return;
          phase = 'result';
          ws.send(
            JSON.stringify({ id: 1, type: 'calendar/event/delete', entity_id: target, uid: old.uid })
          );
        } else if (phase === 'result' && message.type === 'result' && message.id === 1) {
          finish(message.success === true);
        } else finish(false);
      } catch {
        finish(false);
      }
    });
  });
}
function homeAssistant(target, token, { send = fetch, Socket = WebSocket, sleep = wait } = {}) {
  if (!TARGET.test(target) || !token) throw new Error('Missing calendar configuration.');
  async function request(path, body) {
    const result = await send(CORE + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (result.status !== 200) throw new Error('Home Assistant did not confirm the request.');
    return result.json();
  }
  async function supported() {
    const entity = await request('states/' + target);
    const flags = entity?.attributes?.supported_features;
    if (
      entity.entity_id !== target ||
      entity.state === 'unavailable' ||
      !Number.isInteger(flags) ||
      (flags & 3) !== 3
    )
      throw new Problem(409, 'Select a writable Home Assistant calendar with create and delete support.');
  }
  // REST calendar listings include UIDs. calendar.get_events may omit them.
  function windowFor(date) {
    const midnight = +Model.dateOf(date);
    const query = new URLSearchParams({
      start: iso(midnight - 86400000),
      end: iso(midnight + 3 * 86400000),
    });
    return async () => {
      const events = await request('calendars/' + target + '?' + query);
      if (!Array.isArray(events) || events.some((e) => typeof e !== 'object' || !e))
        throw new Error('Calendar unavailable.');
      return events;
    };
  }
  async function create(row) {
    const data = {
      entity_id: target,
      summary: row.preset.name,
      description: row.description,
      start_date_time: iso(row.start),
      end_date_time: iso(row.end),
    };
    if (row.preset.location) data.location = row.preset.location;
    const result = await request('services/calendar/create_event', data);
    if (!Array.isArray(result)) throw new Error('Unconfirmed response.');
  }
  // Read-only retries handle integration refresh. Calendar writes run once.
  async function observe(list, predicate) {
    for (const delay of [0, 300, 700, 1500, 2500]) {
      if (delay) await sleep(delay);
      const events = await list();
      if (predicate(events)) return events;
    }
    throw new Error('Could not verify a unique calendar result.');
  }
  return async function transact({ date, old, next }, journal) {
    if (old && !owns(old, target)) throw new Problem(409, 'No verified ownership record.');
    if (next?.target && next.target !== target) throw new Problem(409, 'Calendar changed.');
    const list = windowFor(date);
    await supported();
    const before = await list();
    if (old) verify(before, old);
    const known = new Set(before.map((e) => e.uid));
    if (next) {
      next.ref = randomBytes(16).toString('hex');
      next.description = Model.description(next.ref);
      if (before.some((e) => hasRef(e, next))) throw new Problem(409, 'Unexpected prior reference.');
      journal('creating', next);
      await create(next);
      const after = await observe(list, (events) => events.some((e) => hasRef(e, next)));
      next.uid = verify(after, next);
      if (known.has(next.uid)) throw new Error('Not a new event.');
      journal('created', next);
    }
    if (old) {
      // Never delete first. Require the original plus its distinct replacement
      // in the same fresh view, without adopting any user-provided identifier.
      journal('removing', next);
      await deleteVerified(
        token,
        target,
        old,
        async () => {
          const current = await list();
          verify(current, old);
          if (next) {
            if (!owns(next, target) || next.uid === old.uid || next.ref === old.ref)
              throw new Error('Unsafe replacement.');
            verify(current, next);
          }
        },
        Socket
      );
      const after = await observe(
        list,
        (events) => !events.some((e) => e.uid === old.uid || hasRef(e, old))
      );
      if (next) verify(after, next);
    }
    return next;
  };
}
module.exports = { Problem, settingsFor, homeAssistant, owns };
