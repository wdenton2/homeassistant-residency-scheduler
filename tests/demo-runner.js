'use strict';
// Execute the exact standalone script with in-memory browser primitives.
// A small test double for the controls used here, not a CSS/layout engine.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash, webcrypto } = require('node:crypto');
const vm = require('node:vm');
const bundle = require('../residency_scheduler/bundle');
const M = require('../residency_scheduler/model');
const tick = () => new Promise((resolve) => setImmediate(resolve));

function controls(html) {
  return [...html.matchAll(/<(button|input)\b([^>]*)>/g)].map(([, tag, raw]) => {
    const attrs = Object.fromEntries([...raw.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
    const dataset = Object.fromEntries(
      Object.entries(attrs)
        .filter(([k]) => k.startsWith('data-'))
        .map(([k, v]) => [k.slice(5), v])
    );
    return {
      tag,
      dataset,
      id: attrs.id,
      value: attrs.value
        ?.replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&#39;', "'")
        .replaceAll('&amp;', '&'),
      name: attrs.name,
      type: attrs.type,
      checked: /\bchecked\b/.test(raw),
      disabled: /\sdisabled\b/.test(raw),
      isConnected: true,
      closest() {
        return this;
      },
      focus() {},
      setAttribute(k, v) {
        attrs[k] = v;
      },
    };
  });
}
class Panel {
  constructor() {
    this.listeners = {};
    this.items = [];
    this.open = false;
    this.nodes = {};
  }
  set innerHTML(html) {
    for (const el of this.items) el.isConnected = false;
    this.html = html;
    this.items = controls(html);
    this.nodes = {};
    if (html.includes('<form '))
      this.nodes.form = {
        id: html.match(/<form id="([^"]+)"/)?.[1],
        elements: Object.fromEntries(this.items.filter((x) => x.name).map((x) => [x.name, x])),
      };
  }
  contains(el) {
    return this.items.includes(el);
  }
  querySelector(sel) {
    if (sel === 'form') return this.nodes.form;
    if (sel.startsWith('#')) {
      const item = this.items.find((x) => x.id === sel.slice(1));
      if (item) return item;
    }
    return (this.nodes[sel] ??= { style: {}, focus() {} });
  }
  querySelectorAll(sel) {
    if (sel.startsWith('input[name=date]'))
      return this.items.filter(
        (x) => x.name === 'date' && !x.disabled && (!sel.includes(':checked') || x.checked)
      );
    return this.items.filter((x) => Object.hasOwn(x.dataset, sel.slice(6, -1)));
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
  addEventListener(k, f) {
    this.listeners[k] = f;
  }
}
async function loadDemo(html, storage = new Map(), transport) {
  assert.ok(html.includes(transport ? "connect-src 'self'" : "connect-src 'none'"));
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const hash = createHash('sha256').update(script).digest('base64');
  assert.ok(html.includes("script-src 'sha256-" + hash + "'"));
  if (!transport)
    assert.doesNotMatch(script, /fetch\(|XMLHttpRequest|supervisor\/core|WebSocket|SUPERVISOR_TOKEN/);
  const app = new Panel(),
    sheet = new Panel(),
    toast = {},
    announce = {},
    listeners = {};
  const media = {
    matches: false,
    addEventListener(kind, fn) {
      assert.equal(kind, 'change');
      this.onchange = fn;
    },
    change(matches) {
      this.matches = matches;
      this.onchange?.({ matches });
    },
  };
  const root = { dataset: {} },
    bar = {};
  const document = {
    documentElement: root,
    querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? bar : null),
    activeElement: {},
    getElementById: (k) => ({ app, sheet, toast, announce })[k],
    addEventListener: (k, f) => {
      listeners[k] = f;
    },
  };
  const context = vm.createContext({
    document,
    window: {
      addEventListener() {},
      matchMedia: (query) => {
        assert.equal(query, '(prefers-color-scheme: dark)');
        return media;
      },
    },
    crypto: webcrypto,
    setTimeout: () => 0,
    clearTimeout() {},
    FormData: class {
      constructor(f) {
        this.get = (k) => f.elements[k].value;
      }
    },
    localStorage: { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) },
  });
  if (transport) context.fetch = transport;
  vm.runInContext(script, context, { timeout: 2000 });
  await tick();
  assert.match(app.html, /class="month-grid"/);
  const state = () => JSON.parse(vm.runInContext('JSON.stringify(StorageAdapter.load())', context));
  function tap(action, data = {}) {
    const panel = sheet.open ? sheet : app;
    const target = panel.items.find(
      (x) => x.dataset.action === action && Object.keys(data).every((k) => x.dataset[k] === data[k])
    );
    assert.ok(target, 'Missing control ' + action + ' ' + JSON.stringify(data));
    assert.ok(!target.disabled, 'Disabled control ' + action);
    listeners.click({ target });
  }
  async function click(...args) {
    tap(...args);
    await tick();
  }
  async function submit() {
    const form = sheet.querySelector('form');
    sheet.listeners.input({ target: form });
    assert.ok(!sheet.querySelector('#apply-day').disabled, 'Expected a valid change');
    sheet.listeners.submit({ target: form, preventDefault() {} });
    await tick();
  }
  return { app, sheet, state, tap, click, toast, submit, media, root, bar };
}

async function run(html, log = () => {}) {
  const storage = new Map();
  const { app, sheet, state, tap, click, toast, submit } = await loadDemo(html, storage);
  const today = M.today(M.DEFAULT_ZONE),
    month = M.range(today, 'month');
  const date = month.start;
  assert.equal(app.items.filter((el) => el.dataset.action === 'cycle').length, month.visible.length);
  const sample = Object.keys(state().plan.drafts).length;
  assert.ok(sample >= 12);
  log('Opened ' + today.slice(0, 7) + ' with ' + sample + ' sample shifts.');
  await click('about');
  await click('blank');
  await click('reset-blank');
  assert.deepEqual(state().plan.drafts, {});
  for (const id of ['day', 'call', 'night', 'full', undefined]) {
    await click('cycle', { date });
    assert.equal(state().plan.drafts[date], id);
    if (id) assert.ok(app.html.includes(state().plan.presets.find((p) => p.id === id).name));
  }
  log('Cycled Day → Call → Night → 24-hour → Off.');
  await click('undo');
  assert.equal(state().plan.drafts[date], 'full');
  await click('redo');
  assert.equal(state().plan.drafts[date], undefined);
  tap('cycle', { date });
  tap('cycle', { date });
  tap('cycle', { date });
  await tick();
  assert.equal(state().plan.drafts[date], 'night');
  await click('week');
  assert.equal(app.items.filter((el) => el.dataset.action === 'cycle').length, 7);
  assert.match(app.html, /7 PM – 7 AM/);
  await click('next');
  await click('prev');
  await click('month');
  await click('next');
  assert.match(app.html, new RegExp(M.moveMonth(date, 1)));
  await click('prev');
  await click('picker');
  await click('year-next');
  await click('year-prev');
  await click('go-month', { date });
  log('Checked undo, redo, rapid taps, week navigation and month picker.');
  await click('presets');
  await click('add');
  const form = sheet.querySelector('form');
  assert.ok(form, toast.textContent);
  for (const [k, v] of Object.entries({
    name: 'Clinic',
    location: 'West clinic & OR',
    start: '08:30',
    end: '16:45',
  }))
    form.elements[k].value = v;
  await click('color', { color: '#df4569' });

  sheet.listeners.submit({ target: form, preventDefault() {} });
  await tick();
  const preset = state().plan.presets.at(-1);
  assert.equal(preset.name, 'Clinic');

  assert.equal(preset.color, '#df4569');
  await click('close');
  const second = M.plus(date, 1);
  for (let i = 0; i < 5; i++) tap('cycle', { date: second });
  await tick();
  assert.equal(state().plan.drafts[second], preset.id);
  assert.doesNotMatch(app.html.split('class="month-grid"')[1].split('</section>')[0], /<svg|event-title/);
  await click('review', { date: second });
  assert.match(sheet.html, /West clinic &amp; OR/);
  await click('add-day');
  const receipt = state().receipts[second];
  assert.equal(Object.keys(state().receipts).length, 1);
  assert.equal(state().plan.drafts[date], 'night');
  assert.equal(receipt.preset.location, 'West clinic & OR');
  assert.match(receipt.description, /^Created by Residency Scheduler\nReference: [a-f0-9]{32}$/);
  assert.equal(receipt.status, 'simulated');
  log('Added a single clinic date. Other shifts remained drafts.');
  // The last preset cycles to Off, then Day, then Call. All three taps
  // change only the local plan and leave the date controls on screen.
  await click('cycle', { date: second });
  assert.equal(sheet.open, false);
  assert.match(app.html, /Pending removal/);
  assert.equal(state().plan.pending[second].action, 'remove');
  tap('cycle', { date: second });
  await click('cycle', { date: second });
  assert.equal(sheet.open, false);
  assert.deepEqual(state().receipts[second], receipt);
  assert.equal(state().plan.pending[second].name, 'Call');
  await click('review', { date: second });
  assert.match(sheet.html, /From Clinic/);
  assert.match(sheet.html, /To Call/);
  await click('review-edit');
  assert.match(sheet.html, /Update shift/);
  const edit = sheet.querySelector('form');
  edit.elements.start.value = '08:45';
  edit.elements.location.value = 'North Pavilion';
  await submit();
  assert.equal(state().receipts[second].preset.start, '08:45');
  assert.equal(state().receipts[second].preset.location, 'North Pavilion');
  assert.equal(state().receipts[second].preset.name, 'Call');
  assert.notEqual(state().receipts[second].description, receipt.description);
  assert.equal(state().plan.presets[1].start, '07:00');
  assert.equal(state().plan.drafts[date], 'night');
  log('Changed only that shift to Call and adjusted its time and location.');
  await click('week');
  assert.match(app.html, /class="week-grid"/);
  assert.match(app.html, /class="block/);
  await click('day', { date });
  sheet.querySelector('form').elements.location.value = 'South Wing';
  await click('save-day');
  assert.equal(state().plan.drafts[date].location, 'South Wing');
  await click('month');
  await click('presets');
  await click('edit', { id: preset.id });
  await click('remove');
  await click('remove-confirm');
  assert.equal(state().plan.presets.length, 4);
  await click('close');
  await click('more');
  await click('clear');
  await click('clear-confirm');
  assert.equal(Object.keys(state().plan.drafts).length, 0);
  assert.equal(state().receipts[second].preset.name, 'Call');
  const reloaded = await loadDemo(html, storage);
  assert.equal(reloaded.state().receipts[second].preset.name, 'Call');
  await reloaded.click('cycle', { date: second });
  await reloaded.click('day', { date: second });
  await reloaded.click('remove-day');
  await reloaded.click('back-day');
  assert.ok(reloaded.state().receipts[second]);
  await reloaded.click('remove-day');
  await reloaded.click('remove-day-confirm');
  assert.equal(reloaded.state().receipts[second], undefined);
  await reloaded.click('about');
  await reloaded.click('sample');
  await reloaded.click('reset-sample');
  assert.equal(Object.keys(reloaded.state().receipts).length, 0);
  assert.equal(Object.keys(reloaded.state().plan.drafts).length, sample);
  log('Verified weekly editing, draft clearing, persistence, removal confirmation and reset.');
  await reloaded.click('theme', { mode: 'dark' });
  assert.equal(reloaded.root.dataset.theme, 'dark');
  await reloaded.click('theme', { mode: 'light' });
  assert.equal(reloaded.root.dataset.theme, 'light');
  await reloaded.click('theme', { mode: 'auto' });
  reloaded.media.change(true);
  assert.equal(reloaded.root.dataset.theme, 'dark');
  const dates = Object.keys(reloaded.state().plan.drafts).filter((d) => month.visible.includes(d));
  await reloaded.click('review-period');
  assert.equal(reloaded.sheet.html.match(/<li>/g).length, dates.length);
  assert.equal(Object.keys(reloaded.state().receipts).length, 0);
  await reloaded.click('send-period');
  assert.deepEqual(Object.keys(reloaded.state().receipts).sort(), dates.sort());
  const before = reloaded.state().receipts;
  const day = dates.find((d) => before[d].preset.id === 'day');
  const other = dates.find((d) => d !== day);
  await reloaded.click('cycle', { date: day });
  assert.equal(reloaded.sheet.open, false);
  assert.match(reloaded.app.html, />Update<\/button>/);
  const numberOfTaps = 4 - reloaded.state().plan.presets.findIndex((p) => p.id === before[other].preset.id);
  for (let step = 0; step < numberOfTaps; step++) reloaded.tap('cycle', { date: other });
  await reloaded.click('review-period');
  assert.match(reloaded.sheet.html, /Includes 1 removal/);
  assert.match(reloaded.sheet.html, /Simulate 2 changes/);
  assert.deepEqual(reloaded.state().receipts, before);
  await reloaded.click('send-period');
  assert.equal(reloaded.state().receipts[day].preset.id, 'call');
  assert.equal(reloaded.state().receipts[other], undefined);
  log('Cycled two confirmed dates, then simulated an update and a removal with one confirmation.');
  log(
    'Checked three appearance modes and simulated ' +
      dates.length +
      ' changes in one month. No network transport loaded.'
  );
}
module.exports = { run, loadDemo };
if (require.main === module) {
  const html = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : bundle(true);
  run(html, console.log).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
