'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Readable } = require('node:stream');
const { run, loadDemo } = require('./demo-runner');
const M = require('../residency_scheduler/model');
const { Store, homeAssistant, settingsFor } = require('../residency_scheduler/store');
const handler = require('../residency_scheduler/server');
const bundle = require('../residency_scheduler/bundle');

const date = '2027-01-04',
  next = M.plus(date, 1),
  third = M.plus(date, 2);
const zone = M.DEFAULT_ZONE;
const options = { calendar_entity: 'calendar.example_work', time_zone: zone, publish_enabled: true };
const settings = settingsFor(options, 'test');
const target = options.calendar_entity;
function seeded(t, fn = async () => {}, conf = settings, file = ':memory:') {
  const store = new Store(file, conf, fn);
  if (t) t.after(() => store.close());
  const plan = M.freshPlan();
  plan.drafts = { [date]: 'day', [next]: 'night', [third]: 'full' };
  store.save({ plan, revision: 0 });
  return store;
}
test('standalone demo interaction sequence', async () => run(bundle(true)));
test('live client and demo are separate artifacts', () => {
  const ha = bundle(false);
  assert.match(ha, /connect-src 'self'/);
  // The only client preference stored in ingress is the display mode.
  assert.match(ha, /const appearanceKey = 'residency-scheduler:appearance'/);
  const withoutPreference = ha
    .replaceAll('localStorage.getItem(appearanceKey)', '')
    .replace(/localStorage\.setItem\(appearanceKey,\s*mode\)/g, '');
  assert.doesNotMatch(
    withoutPreference,
    /localStorage|SUPERVISOR_TOKEN|http:\/\/supervisor|residency-scheduler:demo/
  );
  assert.match(ha, /fetch\(\s*'.\/api\/'\s*\+\s*path/);
  assert.doesNotMatch(bundle(true), /fetch\(|http:\/\/supervisor|SUPERVISOR_TOKEN/);
});
test('demo storage fallback and stale tab protection', async () => {
  const blocked = await loadDemo(bundle(true), {
    get() {
      throw new Error('unavailable');
    },
  });
  assert.equal(blocked.state().settings.ephemeral, true);
  assert.match(blocked.app.html, /Browser storage is unavailable/);
  const map = new Map();
  const a = await loadDemo(bundle(true), map),
    b = await loadDemo(bundle(true), map);
  const current = M.today(zone);
  await a.click('cycle', { date: current });
  await b.click('cycle', { date: current });
  assert.match(b.app.html, /Another tab changed/);
});
test('escaped user-provided text is inert in the editor, review and schedule', () => {
  const context = vm.createContext({});
  for (const name of ['model.js', 'web/demo.js', 'web/views.js']) {
    const js = fs.readFileSync(path.join(__dirname, '../residency_scheduler', name), 'utf8');
    vm.runInContext(js, context);
  }
  const rendered = vm.runInContext(
    `(() => {
    const state=StorageAdapter.load(), p=state.plan.presets[0], d=Scheduler.today(state.settings.zone);
    p.name='<img src=x onerror="oops()">'; p.location='<script>bad</script>';
    state.plan.drafts[d]=p.id;
    return Views.edit(p,false,1)+Views.one(state,d,p)+Views.page(state,{focus:d,view:'month'});
  })()`,
    context
  );
  assert.doesNotMatch(rendered, /<img|<script>/);
  assert.match(rendered, /&lt;img/);
  assert.match(rendered, /&lt;script/);
});
test('month padding, leap years and Sunday weeks across years', () => {
  assert.equal(M.range('2028-02-01', 'month').visible.length, 29);
  assert.equal(M.range('2026-08-23', 'month').days.length, 42);
  assert.equal(M.range('2026-02-01', 'month').days.length, 28);
  assert.equal(M.range('2027-01-01', 'week').start, '2026-12-27');
  assert.equal(M.moveMonth('2026-01-31', 1), '2026-02-28');
  assert.equal(M.moveMonth('2028-01-31', 1), '2028-02-29');
  assert.equal(M.moveMonth('2026-12-31', 1), '2027-01-31');
  assert.ok(!M.validDate('2027-02-29'));
});
test('normal, overnight, midnight and actual 24-hour shifts', () => {
  const [day, call, night, full] = M.freshPlan().presets;
  assert.equal(M.interval(date, day, zone).minutes, 600);
  assert.equal(M.interval(date, call, zone).minutes, 840);
  assert.equal(M.interval(date, night, zone).minutes, 720);
  assert.equal(M.interval('2027-12-31', night, zone).finish.date, '2028-01-01');
  assert.equal(M.interval(date, { start: '23:00', end: '00:00' }, zone).minutes, 60);
  assert.equal(M.interval(date, full, zone).minutes, 1440);
  assert.equal(M.interval('2027-03-13', night, zone).minutes, 660);
  assert.equal(M.interval('2027-11-06', night, zone).minutes, 780);
  assert.equal(M.interval('2027-03-13', full, zone).finish.time, '08:00');
  assert.equal(M.interval('2027-11-06', full, zone).finish.time, '06:00');
  assert.equal(M.interval('2027-11-06', full, zone).minutes, 1440);
  assert.equal(M.interval('2027-03-13', full, zone).minutes, 1440);
  assert.equal(M.interval('2027-03-13', night, 'Asia/Kathmandu').minutes, 720);
});
test('skipped and repeated clock readings are blocked', () => {
  assert.throws(() => M.interval('2027-03-14', { start: '02:30', end: '09:00' }, zone), /clock change/);
  assert.throws(() => M.interval('2027-11-07', { start: '01:30', end: '09:00' }, zone), /clock change/);
  assert.throws(() => M.interval('2027-03-13', { start: '22:00', end: '02:30' }, zone), /clock change/);
});
test('unconfigured, unarmed or missing-token setups cannot send', async (t) => {
  for (const conf of [
    settingsFor({}, 'token'),
    settingsFor({ ...options, publish_enabled: false }, 'token'),
    settingsFor(options, ''),
    settingsFor({ ...options, publish_enabled: 'true' }, 'token'),
  ]) {
    assert.equal(conf.enabled, false);
    let calls = 0;
    const db = seeded(t, async () => calls++, conf);
    await assert.rejects(db.commit(input()), /disabled/);
    assert.equal(calls, 0);
  }
  for (const val of [
    'all',
    'calendar.x,calendar.y',
    'calendar.*',
    '/calendar.test',
    'calendar.x/other',
    'light.example',
  ])
    assert.throws(() => settingsFor({ ...options, calendar_entity: val }, 'token'), /exactly one/);
});
function input(action = 'add', revision = 1, day = date, idx = 0) {
  return {
    action,
    date: day,
    target,
    zone,
    revision,
    preset: action === 'remove' ? null : M.freshPlan().presets[idx],
  };
}
function fakeHA() {
  const api = { events: [], creates: [], deletes: [], log: [], flags: 3 };
  let number = 0;
  const send = async (url, req) => {
    assert.equal(req.headers.Authorization, 'Bearer test');
    assert.equal(req.redirect, 'error');
    assert.ok(url.startsWith('http://supervisor/core/api/'));
    if (req.method === 'GET') {
      if (url.endsWith('/states/' + target))
        return Response.json({ entity_id: target, attributes: { supported_features: api.flags } });
      assert.ok(url.includes('/calendars/' + target + '?start='));
      api.log.push('list');
      return Response.json(api.read ? api.read(api.events) : api.events);
    }
    assert.equal(req.method, 'POST');
    assert.equal(url, 'http://supervisor/core/api/services/calendar/create_event');
    const body = JSON.parse(req.body);
    api.creates.push(body);
    api.log.push('add');
    const event = {
      uid: 'shift' + ++number + '@google.com',
      summary: body.summary,
      description: body.description,
      start: { dateTime: body.start_date_time },
      end: { dateTime: body.end_date_time },
      location: body.location || null,
      status: 'confirmed',
    };
    api.events.push(event);
    api.onCreate?.(event);
    return Response.json([]);
  };
  class Socket extends EventTarget {
    constructor(url) {
      super();
      assert.equal(url, 'ws://supervisor/core/websocket');
      this.reply({ type: 'auth_required' });
    }
    reply(msg) {
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(msg) })));
    }
    send(raw) {
      const msg = JSON.parse(raw);
      if (msg.type === 'auth') {
        assert.equal(msg.access_token, 'test');
        api.beforeDelete?.();
        this.reply({ type: 'auth_ok' });
      } else {
        assert.deepEqual(Object.keys(msg).sort(), ['entity_id', 'id', 'type', 'uid']);
        assert.equal(msg.type, 'calendar/event/delete');
        assert.equal(msg.entity_id, target);
        api.log.push('delete');
        api.deletes.push(msg.uid);
        if (!api.keep) api.events = api.events.filter((e) => e.uid !== msg.uid);
        this.reply({ type: 'result', id: msg.id, success: !api.deny });
      }
    }
    close() {}
  }
  api.transport = homeAssistant(target, 'test', { send, Socket, sleep: async () => {} });
  return api;
}

test('single-date requests only, rejected data cannot smuggle in a target or ID', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  for (const invalid of [
    { dates: [date, next] },
    { ...input(), uid: 'foreign' },
    { ...input(), description: 'new' },
    { ...input(), preset: { ...input().preset, uid: 'outside' } },
    { ...input(), target: 'calendar.other' },
    { ...input(), zone: 'UTC' },
    input('remove'),
    input('replace'),
    input('add', 0),
    input('add', 1, '2026-02-29'),
    input('delete'),
  ])
    await assert.rejects(db.commit(invalid));
  const plan = db.read().plan;
  assert.throws(() => db.save({ revision: 1, plan, receipts: {} }));
  assert.throws(() => db.save({ revision: 0, plan }));
  for (const extra of [
    { event_id: 'outside' },
    { uid: 'external' },
    { location: '\n' },
    { start: '25:00' },
    { name: '' },
    { color: 'xxx' },
  ]) {
    const bad = M.copy(plan);
    Object.assign(bad.presets[0], extra);
    assert.throws(() => db.save({ revision: 1, plan: bad }));
  }
  assert.equal(api.log.length, 0);
});
test('create, verify replacement, then remove only the correct event on the same calendar', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const original = {
    uid: 'external@google.com',
    summary: 'Day',
    description: M.DESCRIPTION,
    start: '2027-01-04T12:00:00Z',
    end: '2027-01-04T22:00:00Z',
  };
  api.events.push(original);
  const result = await db.commit(input());
  assert.equal(result.receipts[date].editable, true);
  assert.equal(result.plan.drafts[next], 'night');
  assert.equal(result.plan.drafts[third], 'full');
  assert.equal(api.creates[0].entity_id, target);
  assert.equal(api.creates[0].start_date_time, '2027-01-04T12:00:00.000Z');
  assert.equal(api.creates[0].end_date_time, '2027-01-04T22:00:00.000Z');
  assert.equal('location' in api.creates[0], false);
  assert.match(api.creates[0].description, /^Created by Residency Scheduler\nReference: [a-f0-9]{32}$/);
  assert.doesNotMatch(JSON.stringify(result), /Reference:|@google.com|external/);
  const replacement = input('replace', 2, date, 2);
  replacement.preset.location = 'West clinic';
  api.log = [];
  const changed = await db.commit(replacement);
  assert.equal(changed.receipts[date].editable, true);
  assert.equal(changed.receipts[date].preset.location, 'West clinic');
  assert.equal(api.creates[1].end_date_time, '2027-01-05T12:00:00.000Z');
  assert.notEqual(api.creates[0].description, api.creates[1].description);
  assert.deepEqual(api.log, ['list', 'add', 'list', 'list', 'delete', 'list']);
  assert.deepEqual(api.deletes, ['shift1@google.com']);
  assert.equal(api.events.length, 2);
  const final = await db.commit(input('remove', 3));
  assert.equal(final.receipts[date], undefined);
  assert.deepEqual(api.deletes, ['shift1@google.com', 'shift2@google.com']);
  assert.deepEqual(api.events, [original]);
  await assert.rejects(db.commit(input('remove', 4)));
});
test('denies adoption of an exact copied label, time, or even reference without local proof', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  api.events.push({ uid: 'outside@google.com', description: M.description('f'.repeat(32)) });
  await assert.rejects(db.commit(input('remove')));
  await db.commit(input());
  const row = db.raw(date);
  delete row.ref;
  delete row.uid;
  db.db.prepare('UPDATE receipts SET details=?').run(JSON.stringify(row));
  assert.equal(db.read().receipts[date].editable, false);
  await assert.rejects(db.commit(input('remove', 2)));
  assert.deepEqual(api.deletes, []);
});
test('any change to the stored event, copied reference, recurring event or ambiguous UID stops both operations', async (t) => {
  for (const change of [
    (e) => (e.uid = 'different-id'),
    (e) => (e.location = 'other'),
    (e) => (e.summary = 'Different'),
    (e) => (e.start.dateTime = '2027-01-04T12:01:00Z'),
    (e) => (e.end.dateTime = '2027-01-04T22:10:00Z'),
    (e) => (e.description = M.DESCRIPTION),
    (e) => (e.rrule = 'FREQ=DAILY'),
    (e) => (e.recurrence_id = 'instance'),
    (e) => (e.status = 'cancelled'),
    (e) => (e.start = { date: date }),
    (e) => (e.uid = null),
    (e, all) => all.push({ ...e, uid: 'different-id' }),
    (e, all) => all.push({ ...e, description: 'manual' }),
  ]) {
    const api = fakeHA(),
      db = seeded(t, api.transport);
    await db.commit(input());
    change(api.events[0], api.events);
    await assert.rejects(db.commit(input('replace', 2, date, 1)), /ambiguous/);
    await assert.rejects(db.commit(input('remove', 2)), /ambiguous/);
    assert.equal(api.creates.length, 1);
    assert.equal(api.deletes.length, 0);
  }
});
test('an external change during replacement protects the original and stops retries', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  await db.commit(input());
  api.beforeDelete = () => {
    api.events[0].location = 'Edit in Google';
  };
  const result = await db.commit(input('replace', 2, date, 1));
  assert.equal(result.receipts[date].status, 'uncertain');
  assert.equal(result.receipts[date].editable, false);
  assert.equal(api.deletes.length, 0);
  assert.equal(api.events.length, 2);
  await assert.rejects(db.commit(input('remove', 3)));
  assert.equal(api.deletes.length, 0);
});
test('missing UID, reused UID, duplicate or unconfirmed replacement never trigger deletion', async (t) => {
  for (const fn of [
    (e) => delete e.uid,
    (e) => (e.uid = 'shift1@google.com'),
    (e) => (e.description = 'stripped'),
    (e) => (e.uid = ''),
    (e, api) => api.events.push({ ...e, uid: 'different' }),
    () => {
      throw new Error('lost response');
    },
  ]) {
    const api = fakeHA(),
      db = seeded(t, api.transport);
    await db.commit(input());
    api.onCreate = (e) => fn(e, api);
    const result = await db.commit(input('replace', 2, date, 1));
    assert.equal(result.receipts[date].status, 'uncertain');
    assert.equal(api.creates.length, 2);
    assert.equal(api.deletes.length, 0);
    assert.equal(api.events[0].uid, 'shift1@google.com');
  }
});
test('a read-only entity causes no write', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  api.flags = 0;
  await assert.rejects(db.commit(input()), /writable/);
  assert.equal(api.creates.length, 0);
  assert.equal(db.read().revision, 1);
});
test('WS rejection or stale readback locks the day without automatic retries', async (t) => {
  for (const deny of [true, false]) {
    const api = fakeHA(),
      db = seeded(t, api.transport);
    await db.commit(input());
    api.keep = true;
    api.deny = deny;
    const result = await db.commit(input('remove', 2));
    assert.equal(result.receipts[date].status, 'uncertain');
    await assert.rejects(db.commit(input('remove', 3)));
    assert.equal(api.deletes.length, 1);
  }
});
test('stale revisions, repeated actions and concurrent attempts are refused', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const pending = db.commit(input());
  await assert.rejects(db.commit(input()), /progress/);
  assert.throws(() => db.save({ plan: M.freshPlan(), revision: 1 }), /progress/);
  await pending;
  await assert.rejects(db.commit(input()), /changed/);
  await assert.rejects(db.commit(input('add', 2)));
  await assert.rejects(db.commit(input('replace', 2)), /different/);
  const plan = db.read().plan;
  plan.drafts[date] = 'day';
  assert.throws(() => db.save({ plan, revision: 2 }));
  assert.equal(api.creates.length, 1);
});
test('restart preserves ownership, unconfirmed or interrupted writes stay locked', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-tests-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'scheduler.sqlite');
  const api = fakeHA(),
    db = seeded(null, api.transport, settings, file);
  await db.commit(input());
  db.close();
  const again = new Store(file, settings, api.transport);
  assert.equal(again.read().receipts[date].editable, true);
  await again.commit(input('replace', 2, date, 2));
  again.db.exec("UPDATE receipts SET status='pending'");
  again.close();
  const restarted = new Store(file, settings, api.transport);
  assert.equal(restarted.read().receipts[date].status, 'uncertain');
  await assert.rejects(restarted.commit(input('remove', 3)));
  restarted.close();
  assert.deepEqual(api.deletes, ['shift1@google.com']);
});
test('seven proportional columns split midnight across weeks and preserve overlapping handoffs', () => {
  const ctx = vm.createContext({});
  for (const name of ['model.js', 'web/views.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../residency_scheduler', name), 'utf8'), ctx);
  const columns = vm.runInContext(
    `(()=>{
    const plan=Scheduler.freshPlan(),r=Scheduler.range('2027-01-05','week');
    plan.drafts={'2027-01-02':'night','2027-01-03':{...plan.presets[0],start:'06:00'},'2027-01-04':'full'};
    return Views.timeline({plan,settings:{zone:Scheduler.DEFAULT_ZONE},receipts:{}},r);
  })()`,
    ctx
  );
  assert.equal(columns.length, 7);
  assert.equal(columns[0][0].d.date, '2027-01-02');
  assert.equal(columns[0][0].start, 0);
  assert.equal(columns[0][0].stop, 420);
  assert.equal(columns[0][1].lanes, 2);
  assert.equal(columns[1][0].start, 420);
  assert.equal(columns[1][0].stop, 1440);
  assert.equal(columns[2][0].carry, true);
  assert.equal(columns[2][0].stop, 420);
});
test('ingress routing and allowed application operations, in memory', async (t) => {
  const api = fakeHA();
  const serve = handler(seeded(t, api.transport));
  async function request(method, url, data, change = {}) {
    const req = Object.assign(Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []), {
      method,
      url,
      socket: { remoteAddress: '172.30.32.2' },
      headers: {
        'content-type': 'application/json',
        'x-residency-scheduler': '1',
        'x-remote-user-id': 'example',
      },
      ...change,
    });
    const res = {
      setHeader() {},
      writeHead(s) {
        this.status = s;
      },
      end(text) {
        this.body = text;
      },
    };
    await serve(req, res);
    return res;
  }
  assert.equal((await request('GET', '/', null, { socket: { remoteAddress: '127.0.0.1' } })).status, 403);
  assert.equal((await request('GET', '/', null, { headers: {} })).status, 403);
  assert.match((await request('GET', '/')).body, /Residency Scheduler/);
  const state = JSON.parse((await request('GET', '/api/schedule')).body);
  assert.equal(state.revision, 1);
  assert.equal(
    (await request('POST', '/api/shift', input(), { headers: { 'x-remote-user-id': 'example' } })).status,
    403
  );
  for (const route of [
    'PUT /api/shift',
    'PATCH /api/schedule',
    'DELETE /api/schedule',
    'POST /api/update',
    'POST /api/publish',
    'POST /api/delete',
    'POST /api/services/calendar/create_event',
  ]) {
    const [method, url] = route.split(' ');
    assert.equal((await request(method, url, input())).status, 404);
  }
  assert.equal(api.creates.length, 0);
  assert.equal((await request('POST', '/api/schedule', { revision: 1, plan: state.plan })).status, 200);
  assert.equal((await request('POST', '/api/shift', input())).status, 409);
  assert.equal((await request('POST', '/api/shift', input('add', 2))).status, 200);
  assert.equal(api.creates.length, 1);
});

function testTransport(store) {
  const serve = handler(store);
  const transport = async (path, options) => {
    const req = Object.assign(Readable.from(options.body ? [Buffer.from(options.body)] : []), {
      url: path.slice(1),
      method: options.method,
      socket: { remoteAddress: '172.30.32.2' },
      headers: { 'x-remote-user-id': 'example', ...Object.fromEntries(new Headers(options.headers)) },
    });
    const res = {
      setHeader() {},
      writeHead(n) {
        this.status = n;
      },
      end(data) {
        this.data = data;
      },
    };
    await serve(req, res);
    return new Response(res.data, { status: res.status });
  };
  return transport;
}
test('ingress client to add-on to simulated Home Assistant, without opening ports', async (t) => {
  const api = fakeHA();
  const store = new Store(':memory:', settings, api.transport);
  t.after(() => store.close());
  const transport = testTransport(store);
  const ui = await loadDemo(bundle(false), null, transport);
  const d = M.today(zone);
  await ui.click('cycle', { date: d });
  await ui.click('cycle', { date: d });
  await ui.click('cycle', { date: d });
  await ui.click('review', { date: d });
  assert.match(ui.sheet.html, /calendar.example_work/);
  assert.match(ui.sheet.html, /Add to calendar/);
  assert.equal(api.creates.length, 0);
  await ui.click('add-day');
  assert.equal(api.creates.length, 1);
  assert.equal(api.creates[0].summary, 'Night');
  assert.equal(api.creates[0].description.split('\n')[0], M.DESCRIPTION);
  const reload = await loadDemo(bundle(false), null, transport);
  for (let i = 0; i < 3; i++) reload.tap('cycle', { date: d });
  assert.equal(reload.sheet.open, false);
  assert.match(reload.app.html, />Update<\/button>/);
  await reload.click('review', { date: d });
  assert.match(reload.sheet.html, /From Night/);
  assert.match(reload.sheet.html, /To Day/);
  assert.equal(api.creates.length, 1);
  await reload.click('update-day');
  assert.equal(api.creates.length, 2);
  assert.equal(api.creates[1].summary, 'Day');
  assert.deepEqual(api.deletes, ['shift1@google.com']);
  await reload.click('day', { date: d });
  await reload.click('remove-day');
  await reload.click('remove-day-confirm');
  assert.deepEqual(api.deletes, ['shift1@google.com', 'shift2@google.com']);
  assert.equal(api.events.length, 0);
});

async function showMonth(ui, first) {
  await ui.click('picker');
  const offset = Number(first.slice(0, 4)) - Number(M.today(zone).slice(0, 4));
  for (let i = 0; i < Math.abs(offset); i++) await ui.click(offset > 0 ? 'year-next' : 'year-prev');
  await ui.click('go-month', { date: first });
}
function demoFixture(drafts) {
  const plan = M.freshPlan();
  plan.drafts = drafts;
  return new Map([['residency-scheduler:demo:v1', JSON.stringify({ plan, receipts: {}, revision: 0 })]]);
}

test('appearance follows the device only in Auto and persists separately from drafts', async () => {
  const storage = new Map();
  const ui = await loadDemo(bundle(true), storage);
  assert.match(ui.app.html, /data-mode="auto" aria-pressed="true"/);
  assert.equal(ui.root.dataset.theme, 'light');
  ui.media.change(true);
  assert.equal(ui.root.dataset.theme, 'dark');
  assert.equal(ui.bar.content, '#101114');
  await ui.click('theme', { mode: 'light' });
  ui.media.change(false);
  ui.media.change(true);
  assert.equal(ui.root.dataset.theme, 'light');
  await ui.click('week');
  await ui.click('theme', { mode: 'dark' });
  assert.match(ui.app.html, /class="week-grid"/);
  assert.equal(ui.state().revision, 0);
  const again = await loadDemo(bundle(true), storage);
  assert.equal(again.root.dataset.theme, 'dark');
  await again.click('theme', { mode: 'auto' });
  assert.equal(again.root.dataset.theme, 'light');
  await again.click('presets');
  await again.click('edit', { id: 'day' });
  again.sheet.querySelector('form').elements.name.value = 'Day rounds';
  again.media.change(true);
  assert.equal(again.root.dataset.theme, 'dark');
  assert.equal(again.sheet.querySelector('form').elements.name.value, 'Day rounds');
  assert.deepEqual([...storage.keys()], ['residency-scheduler:appearance']);
});

test('solid shift circles and matching weekly labels have readable contrast for custom colors', () => {
  const ctx = vm.createContext({});
  for (const file of ['model.js', 'web/views.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../residency_scheduler', file), 'utf8'), ctx);
  const tones = vm.runInContext('Views.tones', ctx);
  const rgb = (c) =>
    c.startsWith('#')
      ? c.length === 4
        ? c
            .slice(1)
            .split('')
            .map((x) => parseInt(x + x, 16))
        : c
            .slice(1)
            .match(/../g)
            .map((x) => parseInt(x, 16))
      : c.match(/\d+/g).map(Number);
  const luma = (c) =>
    rgb(c)
      .map((x) => x / 255)
      .reduce(
        (l, t, i) =>
          l + [0.2126, 0.7152, 0.0722][i] * (t <= 0.04045 ? t / 12.92 : ((t + 0.055) / 1.055) ** 2.4),
        0.05
      );
  const contrast = (a, b) => Math.max(luma(a), luma(b)) / Math.min(luma(a), luma(b));
  const colors = [...M.PALETTE, '#2984ef', '#f39121', '#9363e8', '#0bad90'];
  for (let i = 0; i < 256; i += 17)
    for (let j = 0; j < 256; j += 17)
      for (let k = 0; k < 256; k += 17)
        colors.push('#' + [i, j, k].map((x) => x.toString(16).padStart(2, '0')).join(''));
  for (const color of colors) {
    const vars = Object.fromEntries(
      tones(color)
        .split(';')
        .map((s) => s.split(':'))
    );
    assert.equal(vars['--base'], color);
    assert.ok(contrast(color, vars['--on']) >= 4.5, color);
    for (const mode of ['light', 'dark'])
      assert.ok(
        contrast(vars['--' + mode + '-ink'], vars['--' + mode + '-tint']) >= 4.5,
        mode + ' ' + color
      );
  }
  const styles = fs.readFileSync(path.join(__dirname, '../residency_scheduler/web/style.css'), 'utf8');
  assert.match(
    styles,
    /\.month-grid :is\(\.planned, \.saved, \.warning\) \.number \{\s*background: var\(--base\);/
  );
  assert.doesNotMatch(
    styles,
    /\.day:nth-child|\.day \{[^}]*border-top|\.planned[^{]*\.number \{[^}]*(?:box-shadow|outline)/
  );
});

test('one review sends all and only the visible week, including saved edits across New Year', async () => {
  const first = '2027-01-01';
  const storage = demoFixture({
    '2026-12-26': 'night',
    '2026-12-27': 'day',
    '2026-12-31': 'night',
    [first]: 'call',
    '2027-01-02': 'full',
    '2027-01-03': 'day',
  });
  const ui = await loadDemo(bundle(true), storage);
  await showMonth(ui, first);
  assert.match(ui.app.html, /Review 3 changes for this month/);
  await ui.click('review', { date: first });
  await ui.click('add-day');
  const old = ui.state().receipts[first];
  await ui.click('day', { date: first });
  assert.ok(ui.sheet.querySelector('#stage-day').disabled);
  await ui.click('close');
  await ui.click('cycle', { date: first });
  assert.equal(ui.sheet.open, false);
  await ui.click('day', { date: first });
  assert.ok(!ui.sheet.querySelector('#stage-day').disabled);
  ui.sheet.querySelector('form').elements.location.value = 'East & West';
  await ui.click('stage-day');
  assert.deepEqual(ui.state().receipts[first], old);
  assert.match(ui.app.html, /Pending edit/);
  const again = await loadDemo(bundle(true), storage);
  await showMonth(again, first);
  await again.click('week');
  assert.match(again.app.html, /Review 4 changes for this week/);
  const before = again.state();
  await again.click('review-period');
  assert.match(again.sheet.html, /From Call/);
  assert.match(again.sheet.html, /To Night/);
  assert.match(again.sheet.html, /East &amp; West/);
  assert.match(again.sheet.html, /Simulate 4 changes/);
  assert.doesNotMatch(again.sheet.html, /Dec 26|<input/);
  assert.equal(again.sheet.html.match(/<li>/g).length, 4);
  await again.click('close');
  assert.deepEqual(again.state(), before);
  await again.click('review-period');
  await again.click('send-period');
  const result = again.state();
  assert.equal(again.sheet.open, false);
  assert.match(again.toast.textContent, /4 changes simulated/);
  assert.deepEqual(result.plan.drafts, { '2026-12-26': 'night', '2027-01-03': 'day' });
  assert.deepEqual(result.plan.pending, {});
  assert.equal(result.receipts[first].preset.location, 'East & West');
  assert.notEqual(result.receipts[first].description, old.description);
  assert.equal(new Set(Object.values(result.receipts).map((r) => r.description)).size, 4);
  assert.doesNotMatch(again.app.html, /data-action="review-period"/);
  await again.click('month');
  assert.match(again.app.html, /Review 1 change for this month/);
  await again.click('review-period');
  await again.click('send-period');
  assert.deepEqual(again.state().plan.drafts, { '2026-12-26': 'night' });
  assert.deepEqual(again.state().receipts[first], result.receipts[first]);
});

test('a full month, rapid taps then review, discard, undo and single-day operations stay independent', async () => {
  const month = M.range('2027-01-01', 'month');
  const dates = Object.fromEntries(month.visible.slice(1).map((d) => [d, 'day']));
  const ui = await loadDemo(bundle(true), demoFixture(dates));
  await showMonth(ui, month.start);
  ui.tap('cycle', { date: month.start });
  ui.tap('cycle', { date: month.start });
  await ui.click('review-period');
  assert.match(ui.sheet.html, /Simulate 31 changes/);
  await ui.click('send-period');
  const saved = ui.state().receipts;
  assert.equal(Object.keys(saved).length, 31);
  assert.equal(saved[month.start].preset.name, 'Call');
  for (const d of [date, third, next]) {
    ui.tap('cycle', { date: d });
    await ui.click('cycle', { date: d });
    assert.equal(ui.sheet.open, false);
    assert.equal(ui.state().plan.pending[d].name, 'Night');
  }
  await ui.click('day', { date: next });
  await ui.click('discard-edit');
  assert.deepEqual(Object.keys(ui.state().plan.pending), [date, third]);
  await ui.click('more');
  await ui.click('clear');
  await ui.click('clear-confirm');
  assert.deepEqual(ui.state().plan.pending, {});
  assert.deepEqual(ui.state().receipts, saved);
  await ui.click('undo');
  await ui.click('week');
  await ui.click('day', { date });
  await ui.submit();
  assert.equal(ui.state().receipts[date].preset.name, 'Night');
  assert.deepEqual(Object.keys(ui.state().plan.pending), [third]);
  await ui.click('day', { date: third });
  await ui.click('remove-day');
  await ui.click('remove-day-confirm');
  assert.deepEqual(ui.state().plan.pending, {});
  assert.equal(ui.state().receipts[third], undefined);
  assert.deepEqual(ui.state().receipts[next], saved[next]);
});

test('an invalid clock change blocks the whole selection before any call', async () => {
  const dates = { '2027-03-12': 'day', '2027-03-14': { ...M.freshPlan().presets[1], start: '02:30' } };
  const ui = await loadDemo(bundle(true), demoFixture(dates));
  await showMonth(ui, '2027-03-01');
  await ui.click('review-period');
  assert.match(ui.sheet.html, /ambiguous or unavailable/);
  assert.ok(ui.sheet.items.find((x) => x.dataset.action === 'send-period').disabled);
  assert.deepEqual(ui.state().receipts, {});
});

test('pending edits cannot introduce foreign events, raw identifiers or edit locked dates', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const plan = db.read().plan;
  plan.pending = { [third]: plan.presets[1] };
  assert.throws(() => db.save({ plan, revision: 1 }));
  let state = await db.commit(input());
  const p = state.plan.presets[1];
  for (const pending of [
    null,
    [],
    { [date]: null },
    { [date]: { ...p, uid: 'unrelated' } },
    { [date]: { ...p, id: 'not-a-preset' } },
  ])
    assert.throws(() => db.save({ plan: { ...state.plan, pending }, revision: 2 }));
  const pending = { [date]: p };
  state = db.save({ plan: { ...state.plan, pending }, revision: 2 });
  db.settings = { ...settings, target: 'calendar.different' };
  const other = db.read();
  assert.equal(M.pendingEdit(other, date), undefined);
  assert.deepEqual(M.changeDates(other, M.range(date, 'month')), [next, third]);
  M.validatePlan(other.plan, other.receipts, other.plan);
  assert.throws(() =>
    db.save({ plan: { ...state.plan, pending: { [date]: { ...p, location: 'Changed' } } }, revision: 3 })
  );
  assert.equal(api.creates.length, 1);
  assert.equal(api.deletes.length, 0);
});

test('one confirmation routes each changed date through verified operations and leaves unrelated events alone', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const external = { uid: 'other', summary: 'Day', description: M.DESCRIPTION };
  api.events.push(external);
  await db.commit(input());
  const ui = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(ui, '2027-01-01');
  await ui.click('cycle', { date });
  assert.equal(ui.sheet.open, false);
  assert.equal(db.read().plan.pending[date].id, 'call');
  await ui.click('review-period');
  assert.equal(api.creates.length, 1);
  assert.equal(api.deletes.length, 0);
  assert.match(ui.sheet.html, /Send 3 changes/);
  assert.match(ui.sheet.html, /calendar.example_work/);
  assert.doesNotMatch(ui.sheet.html, /shift1@google.com/);
  await ui.click('send-period');
  assert.equal(ui.sheet.open, false);
  assert.match(ui.toast.textContent, /3 changes sent/);
  assert.deepEqual(
    api.creates.map((v) => v.summary),
    ['Day', 'Call', 'Night', '24-hour']
  );
  for (const v of api.creates)
    assert.match(v.description, /^Created by Residency Scheduler\nReference: [a-f0-9]{32}$/);
  assert.deepEqual(api.deletes, ['shift1@google.com']);
  assert.deepEqual(api.events[0], external);
  assert.deepEqual(db.read().plan.drafts, {});
  assert.deepEqual(db.read().plan.pending, {});
});

test('a changed original stops a batch, preserving other calendar entries and later work', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  await db.commit(input('add', 1, next, 2));
  const ui = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(ui, '2027-01-01');
  for (let i = 0; i < 4; i++) ui.tap('cycle', { date: next });
  await ui.click('review-period');
  api.events[0].summary = 'Outside correction';
  await ui.click('send-period');
  assert.match(ui.sheet.html, /Stopped on Tue, Jan 5/);
  assert.match(ui.sheet.html, /1 change completed/);
  assert.equal(api.events[0].summary, 'Outside correction');
  assert.equal(api.deletes.length, 0);
  assert.equal(api.creates.length, 2);
  assert.equal(db.read().plan.pending[next].name, 'Call');
  assert.deepEqual(db.read().plan.drafts, { [third]: 'full' });
});

test('batch verification failure locks only the attempted date and never replays', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  api.onCreate = (e) => {
    if (api.creates.length === 2) delete e.uid;
  };
  const ui = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(ui, '2027-01-01');
  await ui.click('review-period');
  await ui.click('send-period');
  assert.equal(db.read().receipts[date].status, 'submitted');
  assert.equal(db.read().receipts[next].status, 'uncertain');
  assert.deepEqual(db.read().plan.drafts, { [third]: 'full' });
  assert.match(ui.sheet.html, /Stopped on Tue, Jan 5/);
  assert.equal(api.creates.length, 2);
  await ui.click('close');
  await ui.click('review-period');
  assert.match(ui.sheet.html, /Send 1 change/);
  assert.equal(api.creates.length, 2);
  assert.equal(api.deletes.length, 0);
});

test('a stale review cannot send the new schedule or overwrite it', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const ui = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(ui, '2027-01-01');
  await ui.click('review-period');
  const changed = db.read().plan;
  changed.drafts[next] = 'call';
  db.save({ plan: changed, revision: 1 });
  await ui.click('send-period');
  assert.match(ui.sheet.html, /Stopped on/);
  assert.equal(api.creates.length, 0);
  assert.deepEqual(db.read().plan, changed);
});

test('a missing response after a confirmed write stops later days without resending', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const serve = testTransport(db);
  let requests = 0;
  const transport = async (path, opts) => {
    const response = await serve(path, opts);
    if (path === './api/shift' && ++requests === 2) throw new Error('Lost response');
    return response;
  };
  const ui = await loadDemo(bundle(false), null, transport);
  await showMonth(ui, '2027-01-01');
  await ui.click('review-period');
  await ui.click('send-period');
  assert.match(ui.sheet.html, /Lost response/);
  assert.equal(api.creates.length, 2);
  assert.equal(db.read().receipts[next].status, 'submitted');
  await ui.click('close');
  await ui.click('review-period');
  assert.match(ui.sheet.html, /Send 1 change/);
  await ui.click('send-period');
  assert.deepEqual(
    api.creates.map((x) => x.summary),
    ['Day', 'Night', '24-hour']
  );
});

test('a second window changing a later day after the first send stops the old batch', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const serve = testTransport(db);
  const transport = async (path, opts) => {
    const response = await serve(path, opts);
    if (path === './api/shift' && api.creates.length === 1 && db.read().revision === 2) {
      const plan = db.read().plan;
      plan.drafts[next] = 'call';
      db.save({ plan, revision: 2 });
    }
    return response;
  };
  const ui = await loadDemo(bundle(false), null, transport);
  await showMonth(ui, '2027-01-01');
  await ui.click('review-period');
  await ui.click('send-period');
  assert.match(ui.sheet.html, /Stopped on Tue, Jan 5/);
  assert.equal(api.creates.length, 1);
  assert.deepEqual(db.read().plan.drafts, { [next]: 'call', [third]: 'full' });
});

test('a full tap cycle restores the original customized shift without writing to the calendar', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const custom = input();
  custom.preset = { ...custom.preset, start: '06:15', location: 'West Pavilion' };
  const saved = await db.commit(custom);
  const beforeLog = api.log.slice();
  const ui = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(ui, '2027-01-01');
  for (const option of ['call', 'night', 'full', 'remove', undefined]) {
    await ui.click('cycle', { date });
    assert.equal(ui.sheet.open, false);
    const current = db.read();
    const pending = current.plan.pending?.[date];
    assert.equal(pending?.id || pending?.action, option);
    assert.deepEqual(current.receipts, saved.receipts);
    assert.deepEqual(current.plan.drafts, saved.plan.drafts);
    if (option === 'remove') {
      assert.match(ui.app.html, /Pending removal/);
      assert.match(ui.app.html, />Remove<\/button>/);
      await ui.click('undo');
      assert.equal(db.read().plan.pending[date].id, 'full');
      await ui.click('redo');
      assert.equal(db.read().plan.pending[date].action, 'remove');
    } else if (option) {
      assert.match(ui.app.html, />Update<\/button>/);
      assert.match(ui.app.html, /Pending edit/);
    }
  }
  assert.match(ui.app.html, /6:15 AM – 5 PM · West Pavilion · On calendar/);
  assert.doesNotMatch(ui.app.html, />Update<\/button>/);
  assert.deepEqual(api.log, beforeLog);
  assert.deepEqual(M.changeDates(db.read(), M.range(date, 'month')), [next, third]);
});

test('retired presets and empty preset lists still allow a full return to the confirmed event', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const state = await db.commit(input());
  const day = state.plan.presets[0];
  state.plan.presets = [{ ...day, id: 'same-details' }, state.plan.presets[1]];
  state.plan.drafts = {};
  for (const expected of ['call', 'remove', undefined]) {
    state.plan = M.cycle(state, date);
    const edit = M.pendingEdit(state, date);
    assert.equal(edit?.id || edit?.action, expected);
  }
  state.plan.presets = [];
  state.plan = M.cycle(state, date);
  assert.equal(M.isRemoval(M.pendingEdit(state, date)), true);
  state.plan = M.cycle(state, date);
  assert.equal(M.pendingEdit(state, date), undefined);
});

test('a single Update or Remove reviews only the chosen day and preserves other pending changes', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  await db.commit(input());
  await db.commit(input('add', 2, next, 3));
  const ui = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(ui, '2027-01-01');
  await ui.click('cycle', { date: next });
  await ui.click('cycle', { date });
  await ui.click('review', { date });
  assert.match(ui.sheet.html, /Update this shift/);
  assert.match(ui.sheet.html, /From Day/);
  assert.match(ui.sheet.html, /To Call/);
  await ui.click('close');
  assert.equal(api.creates.length, 2);
  await ui.click('review', { date });
  await ui.click('update-day');
  assert.equal(db.read().receipts[date].preset.name, 'Call');
  assert.equal(db.read().plan.pending[next].action, 'remove');
  assert.equal(db.read().plan.drafts[third], 'full');
  assert.deepEqual(api.deletes, ['shift1@google.com']);
  const reload = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(reload, '2027-01-01');
  await reload.click('cycle', { date: next });
  await reload.click('undo');
  await reload.click('review', { date: next });
  assert.match(reload.sheet.html, /Remove this shift/);
  assert.match(reload.sheet.html, /24-hour/);
  await reload.click('close');
  await reload.click('day', { date: next });
  await reload.click('discard-edit');
  assert.deepEqual(db.read().plan.pending, {});
  assert.equal(db.read().receipts[next].preset.name, '24-hour');
  await reload.click('cycle', { date: next });
  await reload.click('review', { date: next });
  await reload.click('remove-day-confirm');
  assert.equal(db.read().receipts[next], undefined);
  assert.deepEqual(api.deletes, ['shift1@google.com', 'shift2@google.com']);
  assert.deepEqual(db.read().plan.drafts, { [third]: 'full' });
});

test('one weekly confirmation handles an update, an explicit Off and an addition, never an outside event', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  await db.commit(input());
  await db.commit(input('add', 2, next, 3));
  const external = { ...api.events[1], uid: 'personal@google.com', description: M.DESCRIPTION };
  api.events.push(external);
  const plan = db.read().plan;
  plan.drafts['2027-01-10'] = 'night';
  db.save({ plan, revision: 3 });
  const ui = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(ui, '2027-01-01');
  await ui.click('cycle', { date });
  await ui.click('week');
  await ui.click('cycle', { date: next });
  assert.equal(ui.sheet.open, false);
  assert.doesNotMatch(ui.app.html, /class="block[^"]*" data-action="day" data-date="2027-01-05"/);
  assert.match(ui.app.html, /Review 3 changes for this week/);
  const pending = db.read();
  await ui.click('review-period');
  assert.match(ui.sheet.html, /<li class="removal">[\s\S]*?Tue, Jan 5[\s\S]*?>Remove<[\s\S]*?24-hour/);
  assert.match(ui.sheet.html, /Includes 1 removal/);
  assert.match(ui.sheet.html, /Send 3 changes/);
  assert.doesNotMatch(ui.sheet.html, /personal@google|Jan 10/);
  await ui.click('close');
  assert.deepEqual(db.read(), pending);
  assert.equal(api.deletes.length, 0);
  await ui.click('review-period');
  await ui.click('send-period');
  assert.equal(ui.sheet.open, false);
  assert.deepEqual(api.deletes, ['shift1@google.com', 'shift2@google.com']);
  assert.equal(db.read().receipts[date].preset.name, 'Call');
  assert.equal(db.read().receipts[next], undefined);
  assert.equal(db.read().receipts[third].preset.name, '24-hour');
  assert.deepEqual(db.read().plan.pending, {});
  assert.deepEqual(db.read().plan.drafts, { '2027-01-10': 'night' });
  assert.ok(api.events.includes(external));
});

test('Off sends nothing if the original changed, then stops all later dates', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  await db.commit(input('add', 1, date, 3));
  const ui = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(ui, '2027-01-01');
  await ui.click('cycle', { date });
  await ui.click('review-period');
  api.events[0].location = 'Changed outside the scheduler';
  await ui.click('send-period');
  assert.match(ui.sheet.html, /Stopped on Mon, Jan 4/);
  assert.equal(api.deletes.length, 0);
  assert.equal(api.creates.length, 1);
  assert.equal(db.read().plan.pending[date].action, 'remove');
  assert.equal(api.events[0].location, 'Changed outside the scheduler');
  assert.deepEqual(db.read().plan.drafts, { [next]: 'night', [third]: 'full' });
});

test('unconfirmed removal locks the date, blocks another cycle and leaves later drafts pending', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  await db.commit(input('add', 1, date, 3));
  api.keep = true;
  const ui = await loadDemo(bundle(false), null, testTransport(db));
  await showMonth(ui, '2027-01-01');
  await ui.click('cycle', { date });
  await ui.click('review-period');
  await ui.click('send-period');
  assert.match(ui.sheet.html, /Stopped on Mon, Jan 4/);
  const locked = db.read();
  assert.equal(locked.receipts[date].status, 'uncertain');
  assert.equal(locked.plan.pending[date], undefined);
  assert.deepEqual(locked.plan.drafts, { [next]: 'night', [third]: 'full' });
  await ui.click('close');
  await ui.click('cycle', { date });
  assert.match(ui.sheet.html, /read-only/);
  assert.deepEqual(api.deletes, ['shift1@google.com']);
  assert.deepEqual(db.read(), locked);
  await ui.click('close');
  await ui.click('review-period');
  assert.doesNotMatch(ui.sheet.html, /Includes 1 removal/);
});

test('removal markers are explicit, bound to a verified date, and cannot carry identifiers', async (t) => {
  const api = fakeHA(),
    db = seeded(t, api.transport);
  const { plan, revision } = await db.commit(input());
  for (const pending of [
    { [next]: { action: 'remove' } },
    { '2027-01-22': { action: 'remove' } },
    { [date]: { action: 'remove', uid: 'other@google.com' } },
    { [date]: { action: 'remove', target } },
    { [date]: { action: 'delete' } },
    { [date]: null },
  ])
    assert.throws(() => db.save({ plan: { ...plan, pending }, revision }));
  db.settings = { ...settings, target: 'calendar.other' };
  assert.throws(() => db.save({ plan: { ...plan, pending: { [date]: { action: 'remove' } } }, revision }));
  assert.deepEqual(M.cycle(db.read(), date), plan);
  assert.deepEqual(api.deletes, []);
});
