'use strict';
const Views = (() => {
  const M = Scheduler;
  const icons = {
    light:
      '<circle cx="12" cy="12" r="4.1"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
    dark: '<path d="M20.7 14A9 9 0 0 1 10 3.3a9 9 0 1 0 10.7 10.7Z"/>',
    more: '<circle cx="12" cy="12" r="9.5"/><path d="M7.5 12h.1M11.9 12h.1M16.4 12h.1" stroke-width="2.5"/>',
    right: '<path d="m9 5 7 7-7 7"/>',
    left: '<path d="m15 5-7 7 7 7"/>',
    down: '<path d="m5 9 7 7 7-7"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
    trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1.1 13a2 2 0 0 0 2 2h7.8a2 2 0 0 0 2-2L19 6m-9 4v7m4-7v7"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.8"/>',
    palette:
      '<path d="M12 2.5a9.5 9.5 0 1 0 0 19c3.9 0-.1-5.5 4-5.5h1C25 16 22 2.5 12 2.5Z"/><circle cx="6.8" cy="11" r=".8"/><circle cx="11" cy="7" r=".8"/><circle cx="16.6" cy="9" r=".8"/>',
  };
  const icon = (name, size = 18) =>
    `<svg aria-hidden="true" focusable="false" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icons[name] || icons.clock}</svg>`;
  const esc = (v) =>
    String(v).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const fmt = (date, options) =>
    M.dateOf(date).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
  const longDay = (key) => fmt(key, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const shortDay = (key) => fmt(key, { weekday: 'short', month: 'short', day: 'numeric' });
  const shortMonth = (key) => fmt(key, { month: 'short' });
  const number = (key) => Number(key.slice(-2));
  const year = (key) => key.slice(0, 4);
  const hour = (t) => {
    const [h, m] = t.split(':').map(Number);
    return (h % 12 || 12) + (m ? ':' + t.slice(3) : '') + (h < 12 ? ' AM' : ' PM');
  };
  const timeRange = (p) => hour(p.start) + ' – ' + hour(p.end);
  const duration = (v) =>
    (Math.floor(v / 60) ? Math.floor(v / 60) + 'h' : '') + (v % 60 ? ' ' + (v % 60) + 'm' : '');
  const totalTime = (v) => (v % 60 ? duration(v) : v / 60 + (v === 60 ? ' hour' : ' hours'));
  const count = (n, thing = 'shift') => n + ' ' + thing + (n === 1 ? '' : 's');
  const disabled = (v) => (v ? ' disabled' : '');
  function tones(color) {
    const valid = /^#[a-fA-F0-9]{6}$/.test(color) ? color : '#2275e2';
    const rgb = valid
      .slice(1)
      .match(/../g)
      .map((s) => parseInt(s, 16));
    const mix = (target, amount) => rgb.map((c) => Math.round(c * (1 - amount) + target * amount));
    const lum = (a) =>
      a.reduce((v, c, i) => {
        const t = c / 255;
        return (
          v + [0.2126, 0.7152, 0.0722][i] * (t <= 0.04045 ? t / 12.92 : Math.pow((t + 0.055) / 1.055, 2.4))
        );
      }, 0);
    // Use each preset's exact fill. Keep numerals and timeline labels readable
    // even with a user-chosen color close to black or white.
    const ink = (background, goal = 5) => {
      const y = lum(background);
      const toBlack = (y + 0.05) / 0.05;
      const toWhite = 1.05 / (y + 0.05);
      const dark = toBlack >= toWhite;
      const minimum = Math.min(goal, Math.max(toBlack, toWhite));
      for (let step = 1; step <= 20; step++) {
        const candidate = mix(dark ? 0 : 255, step / 20);
        const ratio = (lum(candidate) + 0.05) / (y + 0.05);
        if ((dark ? 1 / ratio : ratio) >= minimum) return 'rgb(' + candidate + ')';
      }
      return dark ? '#000' : '#fff';
    };
    const light = mix(255, 0.82),
      night = mix(14, 0.71);
    return `--base:${valid};--on:${ink(rgb, 7)};--light-ink:${ink(light)};--light-tint:rgb(${light});--dark-ink:${ink(night)};--dark-tint:rgb(${night})`;
  }
  const tile = (p) => `<span class="tile" style="${tones(p.color)}"></span>`;
  const pin = (loc) =>
    loc ? `<span class="location">${icon('pin', 13)}<span>${esc(loc)}</span></span>` : '';
  const close = `<button class="round close" data-action="close" aria-label="Close">${icon('x', 17)}</button>`;
  const back = (action) =>
    `<button class="round" data-action="${action}" aria-label="Back">${icon('left')}</button>`;
  const sheetTitle = (text, prev = '') =>
    `<div class="sheet-title">${prev ? back(prev) : ''}<h2 id="sheet-title" tabindex="-1">${text}</h2>${close}</div>`;
  const button = (action, label, cls = 'primary', attrs = '') =>
    `<button class="btn ${cls}" data-action="${action}" ${attrs}>${label}</button>`;
  function title(r, view) {
    const a = r.start,
      b = r.end;
    let name = fmt(a, { month: 'long' }),
      y = year(a);
    if (view === 'week') {
      name =
        shortMonth(a) +
        ' ' +
        number(a) +
        ' – ' +
        (a.slice(0, 7) === b.slice(0, 7) ? '' : shortMonth(b) + ' ') +
        number(b);
      if (year(a) !== year(b)) y = year(a) + '–' + year(b).slice(-2);
    }
    return `${name} <span>${y}</span>`;
  }
  function getDay(state, date, original = false) {
    const receipt = state.receipts[date];
    const pending = original ? undefined : M.pendingEdit(state, date);
    if (M.isRemoval(pending)) return { date, receipt, pending, removing: true };
    const p = pending || receipt?.preset || M.draft(state.plan, date);
    if (!p) return { date };
    let span;
    const zone = receipt?.zone || state.settings.zone;
    try {
      span =
        receipt && !pending
          ? {
              minutes: (receipt.end - receipt.start) / 60000,
              finish: M.localParts(receipt.end, zone),
              start: receipt.start,
              end: receipt.end,
            }
          : M.interval(date, p, zone);
    } catch (e) {
      return { date, p, receipt, pending, error: e.message, text: timeRange(p) };
    }
    const next = span.finish.date !== date;
    const offset = next ? (span.finish.date === M.plus(date, 1) ? 1 : 2) : 0;
    const text = hour(p.start) + ' – ' + hour(span.finish.time);
    return { date, p, receipt, pending, span, next, offset, text };
  }
  const subtitle = (p) =>
    timeRange(p) + (p.start === p.end ? ' · 24h' : p.end < p.start ? ' · next day' : '');
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const statusName = (d) =>
    d.removing
      ? 'Off · Pending removal'
      : d.pending
        ? 'Pending edit'
        : d.receipt
          ? d.receipt.editable
            ? 'On calendar'
            : 'Check calendar'
          : d.p
            ? 'Draft'
            : 'Off';
  function ariaDay(d) {
    return [longDay(d.date), d.p?.name, d.text, d.next ? 'ends next day' : '', d.p?.location, statusName(d)]
      .filter(Boolean)
      .join(', ');
  }
  function dayNumber(day, focus, today, week = false) {
    const { date, p, receipt } = day;
    const style = p ? tones(p.color) : '';
    const kind = !p
      ? ''
      : day.error || (receipt && !receipt.editable)
        ? ' warning'
        : receipt && !day.pending
          ? ' saved'
          : ' planned';
    const label = esc(ariaDay(day));
    return `<button class="day${kind}${focus === date ? ' focused' : ''}" data-action="cycle" data-date="${date}" style="${style}"
      aria-label="${label}" title="${label}"${date === today ? ' aria-current="date"' : ''}>
      ${week ? '<span class="weekday">' + weekdays[M.dateOf(date).getUTCDay()] + '</span>' : ''}<span class="number">${number(date)}</span></button>`;
  }
  function monthView(state, r, focus, today) {
    return `<div class="weekdays" aria-hidden="true">${weekdays.map((w) => '<span>' + w + '</span>').join('')}</div>
      <div class="month-grid" style="--rows:${r.days.length / 7}">${r.days
        .map((d) =>
          d < r.start || d > r.end
            ? `<button class="day outside" data-action="jump" data-date="${d}" aria-label="Go to ${longDay(d)}"><span class="number">${number(d)}</span></button>`
            : dayNumber(getDay(state, d), focus, today)
        )
        .join('')}</div>`;
  }
  const minute = (t) => Number(t.substring(0, 2)) * 60 + Number(t.slice(3));
  function timeline(state, r) {
    // Split at wall-clock midnight. Include a preceding shift even when it
    // started outside the visible week. The two pieces edit the same date.
    const columns = r.visible.map(() => []);
    for (let date = M.plus(r.start, -2); date <= r.end; date = M.plus(date, 1)) {
      const d = getDay(state, date);
      if (!d.p || !d.span) continue;
      const end = d.span.finish;
      for (let i = 0; i < 7; i++) {
        const key = r.visible[i];
        if (date > key || end.date < key) continue;
        const start = date === key ? minute(d.p.start) : 0;
        const stop = end.date === key ? minute(end.time) : 1440;
        if (start < stop) columns[i].push({ d, start, stop, carry: date < key, continues: key < end.date });
      }
    }
    return columns.map((items) => {
      // Usually there is a single lane. Split overlapping handoffs side by side.
      const sorted = items.sort((a, b) => a.start - b.start);
      let end = -1,
        group = [],
        lanes = [];
      for (const item of sorted) {
        if (item.start >= end) {
          group = [];
          lanes = [];
        }
        let lane = lanes.findIndex((last) => last <= item.start);
        if (lane === -1) lane = lanes.length;
        lanes[lane] = item.stop;
        item.lane = lane;
        group.push(item);
        group.forEach((piece) => (piece.lanes = lanes.length));
        end = Math.max(end, item.stop);
      }
      return sorted;
    });
  }
  function block({ d, start, stop, lane, lanes, carry, continues }) {
    const label = esc(ariaDay(d));
    const title = esc(d.p.name);
    const timing = carry ? 'Until ' + hour(d.span.finish.time) : d.text;
    const height = (stop - start) / 14.4;
    return `<button class="block${carry ? ' carry' : ''}${continues ? ' continues' : ''}${stop - start < 110 ? ' short' : ''}" data-action="day" data-date="${d.date}"
      aria-label="${label}" title="${label}" style="${tones(d.p.color)};top:${start / 14.4}%;height:${height}%;left:${(100 * lane) / lanes}%;width:${100 / lanes}%">
      <b>${title}</b><span class="block-time">${esc(timing)}</span>${d.p.location ? '<span class="block-location">' + esc(d.p.location) + '</span>' : ''}</button>`;
  }
  function weekView(state, r, focus, today) {
    const columns = timeline(state, r);
    const now = M.localParts(Date.now(), state.settings.zone);
    const labels = Array.from(
      { length: 24 },
      (_, i) =>
        `<span class="hour" style="top:${(i * 100) / 24}%">${hour(String(i).padStart(2, '0') + ':00')}</span>`
    ).join('');
    return `<div class="week-head">${r.visible.map((d) => dayNumber(getDay(state, d), focus, today, true)).join('')}</div>
      <div class="week-body"><div class="time-axis" aria-hidden="true">${labels}</div>
        <div class="week-grid">${r.visible
          .map(
            (d, i) => `<div class="column${d === today ? ' current' : ''}">
        <button class="slot" data-action="day" data-date="${d}" aria-label="Edit ${longDay(d)}"></button>
        ${columns[i].map(block).join('')}
        ${d === today ? `<div class="now-line" style="top:${minute(now.time) / 14.4}%" aria-hidden="true"></div>` : ''}</div>`
          )
          .join('')}</div>
      </div>`;
  }
  function selected(state, focus, blocked) {
    const d = getDay(state, focus),
      p = d.p;
    const text =
      d.error ||
      (d.receipt && !d.receipt.editable
        ? 'Check calendar'
        : p
          ? d.text + (d.next ? ' +' + d.offset : '') + (p.location ? ' · ' + p.location : '')
          : 'Off');
    const label = d.receipt && !d.receipt.editable ? 'Details' : p || d.receipt ? 'Edit' : 'Choose shift';
    const canReview = state.settings.enabled && (d.receipt ? d.pending : p);
    const primary = d.removing ? 'Remove' : d.receipt ? 'Update' : 'Add to calendar';
    const detail = d.removing
      ? `<span class="destructive">Pending removal</span> · ${esc(d.receipt.preset.name)}`
      : esc(text) + (p && !d.error && (!d.receipt || d.receipt.editable) ? ' · ' + statusName(d) : '');
    return `<section aria-label="Selected date" class="selection" style="${p ? tones(p.color) : ''}">
      <button class="summary" data-action="day" data-date="${focus}"${disabled(blocked)}>
        <span class="summary-title">${shortDay(focus)}${p ? `<span class="dot"></span>${esc(p.name)}` : d.removing ? ' · Off' : ''}</span>
        <span class="summary-time">${detail}</span>
      </button>
      <div class="single-controls">
        ${button('day', label, 'link', `data-date="${focus}"${disabled(blocked)}`)}
        ${canReview ? button('review', primary, d.removing ? 'primary danger' : 'primary', `data-date="${focus}"${disabled(blocked || d.error)}`) : ''}
      </div>
    </section>`;
  }
  function appearance(mode = 'auto') {
    const option = (id, label, content) =>
      `<button aria-label="${label}" title="${label}" data-action="theme" data-mode="${id}" aria-pressed="${mode === id}">${content}</button>`;
    return `<div class="segment appearance" role="group" aria-label="Appearance">
      ${option('light', 'Light', icon('light', 17))}${option('dark', 'Dark', icon('dark', 16))}${option('auto', 'Auto · Follow device appearance', 'Auto')}
    </div>`;
  }
  function page(state, ui) {
    const { settings, plan } = state;
    const { focus, view, canUndo, canRedo, saving, blocked } = ui;
    const today = M.today(settings.zone),
      r = M.range(focus, view);
    const n = M.changeDates(state, r).length;
    const legend = new Map();
    const register = (p) => legend.set(p.name + '|' + p.color, p);
    plan.presets.forEach(register);
    const scheduled = r.visible.map((d) => getDay(state, d)).filter((d) => d.p);
    scheduled.forEach((d) => register(d.p));
    const hours = scheduled.reduce((n, d) => n + (d.span?.minutes || 0), 0);
    const desc = settings.demo ? 'Demo' : settings.enabled ? 'Home Assistant' : 'Draft only';
    return `<main class="wrap ${view}-view">
      <header class="nav">
        <button class="identity" data-action="about"><span>Residency Scheduler</span><small>${desc}</small></button>
        <div class="segment" role="group" aria-label="Calendar view">
          <button data-action="month" aria-pressed="${view === 'month'}">Month</button>
          <button data-action="week" aria-pressed="${view === 'week'}">Week</button>
        </div>
        <div class="actions">
          ${appearance(ui.mode)}
          <div class="tools"><button class="text-btn" data-action="presets" aria-label="Shift presets"${disabled(blocked)}>Shifts</button>
          <button class="more" data-action="more" aria-label="More options">${icon('more', 23)}</button></div>
        </div>
      </header>
      ${blocked ? `<div class="banner" role="alert">${esc(blocked)} ${button('reload', 'Reload', 'link')}</div>` : ''}
      ${settings.ephemeral ? '<div class="banner">Browser storage is unavailable. Changes last until you close or reload this demo.</div>' : ''}
      <div class="toolbar">
        <h1><button data-action="picker" aria-label="Jump to a month">${title(r, view)}</button></h1>
        <div class="navigation">
          <button data-action="prev" aria-label="Previous ${view}">${icon('left', 21)}</button>
          <button class="today" data-action="today">Today</button>
          <button data-action="next" aria-label="Next ${view}">${icon('right', 21)}</button>
        </div>
      </div>
      <section class="calendar" aria-label="${view === 'month' ? 'Month' : 'Week'} schedule">
        ${view === 'month' ? monthView(state, r, focus, today) : weekView(state, r, focus, today)}
      </section>
      <div class="aux">
        <div class="legend">${[...legend.values()].map((p) => `<span class="key" style="${tones(p.color)}"><i></i>${esc(p.name)}</span>`).join('')}</div>
        <div class="overview"><span class="totals">${count(scheduled.length)} · ${scheduled.some((d) => d.error) ? 'Check times' : duration(hours) || '0h'}</span>
          ${n && settings.enabled ? button('review-period', `Review changes <span>${n}</span>`, 'batch', `aria-label="Review ${count(n, 'change')} for this ${view}"${disabled(blocked)}`) : ''}</div>
      </div>
      ${selected(state, focus, blocked)}
      <footer>
        <span class="hint">${view === 'month' ? 'Tap a date to cycle shifts.' : 'Tap a shift to edit it.'}</span>
        <span class="saving" role="status">${saving ? 'Saving…' : ''}</span>
        <button class="undo" aria-label="Undo" data-action="undo"${disabled(!canUndo || blocked)}>Undo</button>
        <button aria-label="Redo" data-action="redo"${disabled(!canRedo || blocked)}>Redo</button>
      </footer>
    </main>`;
  }
  function more(state, hasDrafts, blocked) {
    return (
      sheetTitle('Schedule options') +
      `<div class="sheet-body article">
    ${button('about', state.settings.demo ? 'Demo settings' : 'Calendar settings', 'secondary full')}
    ${button('clear', 'Discard visible changes', 'secondary full', disabled(!hasDrafts || blocked))}
    <p>Tap a date to cycle through shifts and Off. On a confirmed date, Off queues a removal. Cycle back to the original shift to cancel the change.</p>
    <p>Choose <b>Edit</b> for custom hours or a location. Use <b>Update</b> or <b>Remove</b> for just that day, or <b>Review changes</b> for the whole month or week.</p>
    <p>Auto follows your device’s light or dark appearance.</p></div>`
    );
  }
  function presets(plan) {
    return (
      sheetTitle('Shift presets') +
      `<div class="sheet-body">
      <p>Tap a date to cycle through these shifts, then Off. On a confirmed date, Off queues a removal for review.</p>
      <div class="presets">${
        plan.presets
          .map(
            (p) => `<button class="list-row" data-action="edit" data-id="${p.id}">
        ${tile(p)}<span class="grow"><b>${esc(p.name)}</b><small>${subtitle(p)}</small>${pin(p.location)}</span>${icon('right', 16)}
        </button>`
          )
          .join('') || '<p>Add a preset to start assigning days.</p>'
      }</div></div>
      <div class="sheet-foot">${button('add', icon('plus') + 'Add shift', 'primary full', disabled(plan.presets.length >= 100))}</div>`
    );
  }
  function edit(p, creating, linked) {
    return (
      sheetTitle(creating ? 'New shift' : 'Edit shift', 'presets') +
      `<form id="preset-form">
      <div class="sheet-body form-body">
      <label class="field">Shift name<input name="name" value="${esc(p.name)}" placeholder="e.g. Clinic" maxlength="40" required autocomplete="off"></label>
      <div class="times">
        <label class="field">Starts<input name="start" type="time" value="${p.start}" required></label>
        <label class="field">Ends<input name="end" type="time" value="${p.end}" required></label>
      </div>
      <small id="duration"></small>
      <label class="field"><span>Location <em>Optional</em></span><input name="location" maxlength="180" value="${esc(p.location)}" placeholder="Hospital or clinic" autocomplete="off"></label>
      <fieldset><legend>Color</legend><div class="colors">
        ${M.PALETTE.map((c, i) => `<button type="button" class="swatch" style="${tones(c)}" data-action="color" data-color="${c}" aria-label="${['Blue', 'Orange', 'Purple', 'Teal', 'Pink', 'Indigo', 'Green', 'Slate'][i]}" aria-pressed="${p.color === c}">${icon('check', 16)}</button>`).join('')}
        <label class="custom" title="Custom color">${icon('palette', 20)}<input type="color" name="color" value="${p.color}" aria-label="Custom color"></label>
      </div></fieldset>
      ${linked ? `<small>Changes apply to ${count(linked, 'draft')} across all months. Calendar shifts and one-day overrides stay unchanged.</small>` : ''}
      <p class="error" role="alert" id="form-error"></p>
      </div>
      <div class="sheet-foot">${creating ? '' : `<button type="button" data-action="remove" class="btn link destructive">${icon('trash', 17)}Remove</button>`}
      <button type="submit" class="btn primary ${creating ? 'full' : ''}">${creating ? 'Add shift' : 'Save changes'}</button></div>
      </form>`
    );
  }
  function picker(y, focus) {
    return (
      sheetTitle('Jump to month') +
      `<div class="sheet-body">
      <div class="year-switch"><button class="round" data-action="year-prev" aria-label="Previous year"${disabled(y <= 1901)}>${icon('left')}</button>
        <b>${y}</b><button class="round" data-action="year-next" aria-label="Next year"${disabled(y >= 2198)}>${icon('right')}</button></div>
      <div class="months">${Array.from({ length: 12 }, (_, i) => {
        const d = y + '-' + String(i + 1).padStart(2, '0') + '-01';
        return `<button data-action="go-month" data-date="${d}" aria-pressed="${d === M.first(focus)}">${shortMonth(d)}</button>`;
      }).join('')}</div></div>`
    );
  }
  function about(state) {
    const s = state.settings;
    return (
      sheetTitle(s.demo ? 'Local demo' : 'Calendar connection') +
      `<div class="sheet-body article">
      <p>${
        s.demo
          ? 'Try sample shifts or start with a blank month. Everything stays in this browser. Submissions are simulated.'
          : 'This schedule uses your existing Home Assistant calendar. You can change or remove shifts verified by this installation.'
      }</p>
      <dl><dt>Destination</dt><dd>${esc(s.target || 'Not configured')}</dd><dt>Time zone</dt><dd>${esc(s.zone)}</dd>
      <dt>First line</dt><dd>${M.DESCRIPTION}</dd></dl><p>The second line contains a unique reference for that shift.</p>
      ${
        s.demo
          ? `<p>Resetting replaces all demo shifts, submissions and preset changes.</p>
       ${button('blank', 'Start blank', 'secondary full')}${button('sample', 'Restore sample schedule', 'secondary full')}`
          : '<p>' +
            (s.enabled
              ? 'You can send one date or review all changes in the current month or week.'
              : 'Set the Google calendar entity and enable publishing in the add-on options when ready.') +
            '</p>'
      }</div>`
    );
  }
  function confirmation(title, body, action, label, cancel = 'close', danger = true) {
    return (
      sheetTitle(title) +
      `<div class="sheet-body"><p>${esc(body)}</p></div><div class="sheet-foot">
      ${button(cancel, 'Cancel', 'secondary')}${button(action, label, danger ? 'danger' : 'primary')}</div>`
    );
  }
  function reviewOne(state, d) {
    const s = state.settings;
    const action = d.removing ? 'remove' : d.receipt ? 'replace' : 'add';
    const [title, confirm, label] = {
      add: ['Add this shift?', 'add-day', 'Add to calendar'],
      replace: ['Update this shift?', 'update-day', 'Update'],
      remove: ['Remove this shift?', 'remove-day-confirm', 'Remove'],
    }[action];
    const details = d.removing ? '' : `<dt>Label</dt><dd>${M.DESCRIPTION}</dd>`;
    const note = s.demo
      ? 'Only this date will be simulated. Nothing goes to Google Calendar.'
      : d.removing
        ? 'Only this verified shift will be removed.'
        : d.receipt
          ? 'The original will be removed only after the replacement is verified.'
          : 'A unique reference will appear below the label.';
    return (
      sheetTitle(title) +
      `<div class="sheet-body article">
      <ol class="review-list single-review">${reviewRow(state, { input: { action, date: d.date } }, true)}</ol>
      <dl><dt>Calendar</dt><dd>${esc(s.target)}</dd><dt>Time zone</dt><dd>${esc(s.zone)}</dd>${details}</dl>
      <p>${note}</p>
      <p id="form-error" class="error" role="alert"></p></div>
      <div class="sheet-foot">${d.removing ? button('close', 'Cancel', 'link') : button('review-edit', 'Edit shift', 'link')}${button(confirm, label, d.removing ? 'danger' : 'primary')}</div>`
    );
  }
  function one(state, date, p) {
    const receipt = state.receipts[date],
      s = state.settings;
    const heading = longDay(date);
    const options = state.plan.presets.slice();
    if (!options.some((o) => o.id === p.id)) options.unshift(p);
    const title = receipt ? 'Update shift' : 'Add to calendar';
    const pending = M.pendingEdit(state, date);
    const removing = M.isRemoval(pending);
    return (
      sheetTitle(heading) +
      `<form id="one-form">
      <div class="sheet-body form-body">
      ${receipt ? `<p>On calendar · ${shiftDetail(getDay(state, date, true))}${removing ? '<br><span class="destructive">Pending removal</span>' : ''}</p>` : ''}
      <div class="choices">${options.map((o) => `<button type="button" data-action="choose" data-id="${o.id}" aria-pressed="${p.id === o.id}" style="${tones(o.color)}"><i class="dot"></i>${esc(o.name)}</button>`).join('')}</div>
      <div class="times">
        <label class="field">Starts<input name="start" type="time" value="${p.start}" required></label>
        <label class="field">Ends<input name="end" type="time" value="${p.end}" required></label>
      </div><small id="duration"></small>
      <label class="field"><span>Location <em>Optional</em></span><input name="location" maxlength="180" value="${esc(p.location)}" placeholder="Hospital or clinic" autocomplete="off"></label>
      <p class="destination">${s.demo ? 'Simulated in this browser only' : s.enabled ? esc(s.target) : 'Drafts only. Calendar saving is disabled.'} · ${esc(s.zone.replaceAll('_', ' '))}</p>
      ${
        receipt
          ? `<div class="day-options">
        ${pending ? `<button class="btn link" type="button" data-action="discard-edit">${removing ? 'Keep shift' : 'Discard edit'}</button>` : ''}
        <button class="btn link destructive" type="button" data-action="remove-day"${disabled(!s.enabled)}>Remove shift</button></div>
        <p>${removing ? 'Keep this shift to cancel the removal, or choose a replacement.' : 'Save the edit for review or update this date now. The original stays on the calendar until the replacement is verified.'}</p>`
          : ''
      }
      <p class="error" role="alert" id="form-error"></p>
      </div>
      <div class="sheet-foot">
      ${
        receipt
          ? `<button class="btn secondary" id="stage-day" type="button" data-action="stage-day"${disabled(!s.enabled)}>Save edit</button>`
          : '<button class="btn link" type="button" data-action="save-day">Save draft</button>'
      }
      <button class="btn primary" id="apply-day" type="submit"${disabled(!s.enabled)}>${title}</button>
      </div></form>`
    );
  }
  function shiftDetail(d) {
    if (!d.p) return 'Missing shift';
    return esc(
      d.p.name +
        ' · ' +
        d.text +
        (d.next ? ' (ends ' + shortDay(d.span.finish.date) + ')' : '') +
        (d.p.location ? ' · ' + d.p.location : '')
    );
  }
  function reviewRow(state, { input, error }, single = false) {
    const { date, action } = input;
    const removing = action === 'remove',
      editing = action === 'replace';
    const d = getDay(state, date, removing);
    const label = { add: 'Add', replace: 'Update', remove: 'Remove' }[action];
    return `<li${removing ? ' class="removal"' : ''}>
      <div class="review-row">${d.p ? tile(d.p) : ''}<b>${single ? longDay(date) : shortDay(date)}</b><span>${label}</span></div>
      ${editing ? `<small>From ${shiftDetail(getDay(state, date, true))}</small>` : ''}
      <div class="new-shift">${editing ? 'To ' : ''}${shiftDetail(d)}</div>
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
    </li>`;
  }
  function reviewPeriod(state, period, view, changes) {
    const { demo, target, zone } = state.settings;
    const invalid = changes.some((c) => c.error);
    const rows = changes.map((row) => reviewRow(state, row)).join('');
    const removals = changes.filter((row) => row.input.action === 'remove');
    const removingOnly = removals.length > 0 && removals.length === changes.length;
    const warning = removals.length
      ? `<strong class="removal-count">Includes ${count(removals.length, 'removal')}</strong>`
      : '';
    const n = count(changes.length, 'change');
    const confirm = removingOnly
      ? demo
        ? 'Simulate ' + count(removals.length, 'removal')
        : 'Remove ' + count(removals.length)
      : (demo ? 'Simulate ' : 'Send ') + n;
    return (
      sheetTitle('Review changes') +
      `<div class="sheet-body review-body">
      <div class="review-scope"><b>${title(period, view)}</b><small>${esc(target)} · ${esc(zone.replaceAll('_', ' '))}</small></div>
      <p>${demo ? 'Demo only. No events will be sent to Google Calendar.' : 'Only the changes below will be sent. Keep this window open until they finish.'}</p>
      ${invalid ? '<p class="error">Fix the highlighted dates before sending these changes.</p>' : ''}
      <ol class="review-list">${rows}</ol>
      <p>Changes are grouped by shift start date. Only verified shifts can be updated or removed.</p>
      </div>
      <div class="sheet-foot">${button('close', 'Cancel', 'link')}
      <div class="review-confirm">${warning}${button('send-period', confirm, removingOnly ? 'danger' : 'primary', disabled(invalid || !changes.length))}</div></div>`
    );
  }
  function progress(index, total, date) {
    return `<div class="sheet-body progress" role="status"><h2 id="sheet-title" tabindex="-1">Saving ${index} of ${total}</h2><p>${shortDay(date)} · Keep this window open.</p><progress max="${total}" value="${index - 1}"></progress></div>`;
  }
  function stopped(changes, index, reason) {
    const remaining = changes.length - index - 1;
    return (
      sheetTitle('Stopped on ' + shortDay(changes[index].input.date)) +
      `<div class="sheet-body article"><p>${esc(reason)}</p>
      <p>${count(index, 'change')} completed. ${remaining ? count(remaining, 'later change') + ' left unsent.' : 'There were no later changes.'}</p>
      <p>Check this date on the calendar before continuing. Nothing will be retried automatically.</p></div>`
    );
  }
  function limited(state, date) {
    const d = getDay(state, date);
    const uncertain = ['pending', 'uncertain'].includes(d.receipt.status);
    return (
      sheetTitle('Check calendar') +
      `<div class="sheet-body article">
      <b>${longDay(date)} · ${esc(d.p.name)}</b>
      <p>${uncertain ? 'Home Assistant did not confirm the full change. Check for a missing or duplicate shift in Google Calendar. No retry will run.' : 'This shift does not have a verified reference on the selected calendar.'}</p>
      <p>This date is read-only. Make any corrections directly in Google Calendar.</p></div>`
    );
  }
  return {
    page,
    presets,
    edit,
    picker,
    about,
    more,
    one,
    limited,
    confirmation,
    sheetTitle,
    button,
    esc,
    getDay,
    shortDay,
    duration,
    tones,
    longDay,
    timeline,
    count,
    hour,
    statusName,
    reviewPeriod,
    progress,
    stopped,
    reviewOne,
  };
})();
