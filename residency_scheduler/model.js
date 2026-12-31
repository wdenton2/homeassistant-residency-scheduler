'use strict';

// Shared by the offline demo, the ingress client and the add-on's write boundary.
const Scheduler = (() => {
  const DESCRIPTION = 'Created by Residency Scheduler';
  const DEFAULT_ZONE = 'America/New_York';
  const ICONS = ['sun', 'phone', 'moon', 'clock', 'cross', 'case', 'book', 'star'];
  const PALETTE = ['#83bcff', '#ffb771', '#bca3ff', '#64d6bd', '#df4569', '#5663c7', '#508638', '#64748b'];
  const PRESETS = [
    ['day', 'Day', '07:00', '17:00'],
    ['call', 'Call', '07:00', '21:00'],
    ['night', 'Night', '19:00', '07:00'],
    ['full', '24-hour', '07:00', '07:00'],
  ].map(([id, name, start, end], i) => ({
    id,
    name,
    start,
    end,
    location: '',
    color: PALETTE[i],
    icon: ICONS[i],
  }));
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const freshPlan = () => ({ presets: copy(PRESETS), drafts: {} });
  const dayKey = (d) => d.toISOString().slice(0, 10);
  const dateOf = (key) => new Date(key + 'T00:00:00Z');
  const validDate = (s) =>
    typeof s === 'string' &&
    /^(19|20|21)\d\d-\d\d-\d\d$/.test(s) &&
    Number.isFinite(+dateOf(s)) &&
    dayKey(dateOf(s)) === s;
  const plus = (key, n) => dayKey(new Date(+dateOf(key) + 86400000 * n));
  const first = (key) => key.slice(0, 8) + '01';
  function moveMonth(key, n) {
    const d = dateOf(first(key));
    d.setUTCMonth(d.getUTCMonth() + n);
    const last = plus(dayKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))), -1);
    return dayKey(d).slice(0, 8) + (key.slice(8) > last.slice(8) ? last.slice(8) : key.slice(8));
  }
  function range(key, view) {
    const start = view === 'week' ? plus(key, -dateOf(key).getUTCDay()) : first(key);
    const end = view === 'week' ? plus(start, 6) : plus(moveMonth(start, 1), -1);
    const gridStart = plus(start, -dateOf(start).getUTCDay());
    const gridEnd = plus(end, 6 - dateOf(end).getUTCDay());
    const days = [];
    for (let d = gridStart; d <= gridEnd; d = plus(d, 1)) days.push(d);
    return { start, end, days, visible: days.filter((d) => d >= start && d <= end) };
  }
  const formatters = new Map();
  function localParts(ms, zone) {
    if (!formatters.has(zone))
      formatters.set(
        zone,
        new Intl.DateTimeFormat('en-US', {
          timeZone: zone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        })
      );
    const p = Object.fromEntries(
      formatters
        .get(zone)
        .formatToParts(ms)
        .map((v) => [v.type, v.value])
    );
    return { date: p.year + '-' + p.month + '-' + p.day, time: p.hour + ':' + p.minute };
  }
  const today = (zone) => localParts(Date.now(), zone).date;
  const asUTC = (date, time) => Date.parse(date + 'T' + time + ':00Z');
  const resolved = new Map();
  // Consider both sides of a possible UTC offset change. Never guess a skipped
  // or repeated wall time, even if the browser is in a different time zone.
  function instant(date, time, zone) {
    const key = [date, time, zone].join('|');
    if (resolved.has(key)) return resolved.get(key);
    const wall = asUTC(date, time);
    const offsets = new Set(
      [-36, 0, 36].map((h) => {
        const probe = wall + h * 3600000;
        const p = localParts(probe, zone);
        return asUTC(p.date, p.time) - probe;
      })
    );
    const matches = [...offsets]
      .map((o) => wall - o)
      .filter((ms) => {
        const p = localParts(ms, zone);
        return p.date === date && p.time === time;
      });
    if (matches.length !== 1)
      throw new Error(
        'Choose a different time for ' +
          date +
          '. The clock change makes ' +
          time +
          ' ambiguous or unavailable.'
      );
    if (resolved.size > 4000) resolved.clear();
    resolved.set(key, matches[0]);
    return matches[0];
  }
  function interval(date, preset, zone) {
    const start = instant(date, preset.start, zone);
    const end =
      preset.end === preset.start
        ? start + 86400000
        : instant(preset.end < preset.start ? plus(date, 1) : date, preset.end, zone);
    if (end <= start) throw new Error('Check the shift times for ' + date + '.');
    return { start, end, finish: localParts(end, zone), minutes: (end - start) / 60000 };
  }
  const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  function fields(obj, names) {
    if (
      !object(obj) ||
      Object.keys(obj).length !== names.length ||
      !names.every((k) => Object.hasOwn(obj, k))
    )
      throw new Error('Unrecognized fields.');
  }
  function validatePlan(plan, receipts = {}, previous = {}) {
    // Older schedules without pending edits are still valid.
    const staged = object(plan) && Object.hasOwn(plan, 'pending');
    fields(plan, staged ? ['presets', 'drafts', 'pending'] : ['presets', 'drafts']);
    if (staged && (!object(plan.pending) || Object.keys(plan.pending).length > 5000))
      throw new Error('Invalid pending edits.');
    if (
      !Array.isArray(plan.presets) ||
      plan.presets.length > 100 ||
      !object(plan.drafts) ||
      Object.keys(plan.drafts).length > 5000
    )
      throw new Error('Invalid schedule size.');
    const ids = new Set(),
      names = new Set();
    const time = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
    const label = (s, n) =>
      typeof s === 'string' && s.length <= n && s === s.trim() && !/[\x00-\x1f\x7f]/.test(s);
    for (const p of plan.presets) {
      fields(p, ['id', 'name', 'start', 'end', 'location', 'color', 'icon']);
      if (
        typeof p.id !== 'string' ||
        !/^[a-z0-9-]{1,50}$/.test(p.id) ||
        ids.has(p.id) ||
        !label(p.name, 40) ||
        !p.name ||
        !label(p.location, 180) ||
        !time(p.start) ||
        !time(p.end) ||
        !ICONS.includes(p.icon) ||
        typeof p.color !== 'string' ||
        !/^#[0-9a-fA-F]{6}$/.test(p.color)
      )
        throw new Error('Check the shift name, times, color and location.');
      if (names.has(p.name.toLowerCase()))
        throw new Error('Choose a different shift name. This one is already in use.');
      ids.add(p.id);
      names.add(p.name.toLowerCase());
    }
    for (const [date, selection] of Object.entries(plan.drafts)) {
      const id = object(selection) ? selection.id : selection;
      if (object(selection)) validatePlan({ presets: [selection], drafts: {} });
      if (!validDate(date) || !ids.has(id) || Object.hasOwn(receipts, date))
        throw new Error('Invalid or already submitted date. Reload the schedule.');
    }
    for (const [date, p] of Object.entries(plan.pending || {})) {
      const receipt = receipts[date];
      if (!validDate(date) || !Object.hasOwn(receipts, date) || !receipt)
        throw new Error('A pending change needs an existing shift.');
      // Only an explicit, validated marker means Off. Missing or malformed
      // preset data must never become a removal.
      if (isRemoval(p)) fields(p, ['action']);
      else {
        validatePlan({ presets: [p], drafts: {} });
        if (!ids.has(p.id) && p.id !== receipt.preset.id) throw new Error('Choose a valid preset.');
      }
      // Keep old edits inert when a different calendar is configured. Never
      // allow a new edit to be staged for a locked or unverified receipt.
      if (!receipt.editable && JSON.stringify(previous.pending?.[date]) !== JSON.stringify(p))
        throw new Error('This shift cannot be edited.');
    }
  }
  // A draft can follow a named preset or keep a one-day copy with its own hours.
  function draft(plan, date) {
    const selection = plan.drafts[date];
    return object(selection) ? selection : plan.presets.find((p) => p.id === selection);
  }
  function isRemoval(value) {
    return object(value) && value.action === 'remove';
  }
  function editable(state, date) {
    const r = state.receipts[date];
    return r?.editable === true && r.target === state.settings.target && r.zone === state.settings.zone;
  }
  function cycle(state, date, clear = false) {
    const { plan, receipts, settings } = state;
    const old = receipts[date];
    if (!validDate(date) || (old && (!settings.enabled || !editable(state, date)))) return plan;
    const next = copy(plan);
    const options = next.presets;
    if (!old) {
      const id = draft(plan, date)?.id;
      const i = options.findIndex((p) => p.id === id);
      if (!clear && options[i + 1]) next.drafts[date] = options[i + 1].id;
      else delete next.drafts[date];
      return next;
    }
    // Include the original even if its template has been retired. Returning to
    // it always restores the real event, including any one-day overrides.
    const original = old.preset;
    const alternatives = options.filter(
      (p) => p.id === original.id || ['name', 'start', 'end', 'location'].some((k) => p[k] !== original[k])
    );
    if (!alternatives.some((p) => p.id === original.id)) alternatives.unshift(original);
    const current = pendingEdit(state, date) || original;
    const index = isRemoval(current) ? -1 : alternatives.findIndex((p) => p.id === current.id);
    const selection = clear ? undefined : alternatives[index + 1];
    next.pending ??= {};
    if (!selection) next.pending[date] = { action: 'remove' };
    else if (selection.id === original.id) delete next.pending[date];
    else next.pending[date] = copy(selection);
    return next;
  }
  function prepare(state, input) {
    fields(input, ['action', 'date', 'preset', 'revision', 'target', 'zone']);
    const { action, date, preset, revision, target, zone } = input;
    const old = state.receipts[date];
    if (!state.settings.enabled || target !== state.settings.target || zone !== state.settings.zone)
      throw new Error('Calendar settings changed or saving is disabled. Reload the schedule.');
    if (!validDate(date) || revision !== state.revision || !['add', 'replace', 'remove'].includes(action))
      throw new Error('Invalid date or stale schedule. Reload to continue.');
    if (action === 'add' ? Boolean(old) : !editable(state, date))
      throw new Error('This date cannot be changed. Check the calendar.');
    if (action === 'remove') {
      if (preset !== null) throw new Error('Unexpected data for removal.');
      return null;
    }
    validatePlan({ presets: [preset], drafts: {} });
    if (!state.plan.presets.some((p) => p.id === preset.id) && old?.preset.id !== preset.id)
      throw new Error('Choose an available shift.');
    const { start, end } = interval(date, preset, zone);
    if (
      old &&
      start === old.start &&
      end === old.end &&
      preset.name === old.preset.name &&
      preset.location === old.preset.location
    )
      throw new Error('Choose a different shift, time or location.');
    return { date, preset: copy(preset), start, end, zone, target };
  }
  function pendingEdit(state, date) {
    if (editable(state, date)) return state.plan.pending?.[date];
  }
  // Only shifts starting in this period are in scope. Calendar padding and
  // the continuation of a previous week's overnight shift never add dates.
  function changeDates(state, period) {
    return period.visible.filter((date) => state.plan.drafts[date] || pendingEdit(state, date));
  }
  function reviewChanges(state, period) {
    const { target, zone } = state.settings;
    return changeDates(state, period).map((date) => {
      const edit = pendingEdit(state, date);
      const removing = isRemoval(edit);
      const preset = removing ? null : edit || draft(state.plan, date);
      const input = {
        action: removing ? 'remove' : edit ? 'replace' : 'add',
        date,
        preset: preset ? copy(preset) : null,
        revision: state.revision,
        target,
        zone,
      };
      try {
        prepare(state, input);
        return { input };
      } catch (e) {
        return { input, error: e.message };
      }
    });
  }
  const description = (ref) => DESCRIPTION + '\nReference: ' + ref;
  return {
    DESCRIPTION,
    DEFAULT_ZONE,
    ICONS,
    PALETTE,
    copy,
    freshPlan,
    validDate,
    plus,
    first,
    dateOf,
    moveMonth,
    range,
    localParts,
    today,
    interval,
    fields,
    validatePlan,
    cycle,
    pendingEdit,
    editable,
    isRemoval,
    changeDates,
    reviewChanges,
    draft,
    prepare,
    description,
  };
})();
if (typeof module !== 'undefined') module.exports = Scheduler;
