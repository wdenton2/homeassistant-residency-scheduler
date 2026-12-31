'use strict';
(() => {
  const M = Scheduler,
    V = Views,
    api = StorageAdapter;
  const app = document.getElementById('app'),
    sheet = document.getElementById('sheet');
  const toast = document.getElementById('toast'),
    announce = document.getElementById('announce');
  const appearanceKey = 'residency-scheduler:appearance';
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  let mode = 'auto';
  const modes = ['auto', 'light', 'dark'];
  try {
    const stored = localStorage.getItem(appearanceKey);
    if (modes.includes(stored)) mode = stored;
  } catch {
    /* Private sessions can still switch appearance. */
  }
  function applyTheme() {
    const dark = mode === 'auto' ? !!media?.matches : mode === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.content = dark ? '#101114' : '#ffffff';
  }
  applyTheme();
  if (media?.addEventListener) media.addEventListener('change', applyTheme);
  else media?.addListener?.(applyTheme);
  function setTheme(next) {
    if (!modes.includes(next)) return;
    mode = next;
    applyTheme();
    try {
      localStorage.setItem(appearanceKey, mode);
    } catch {
      /* Use until reload. */
    }
    render();
  }
  let review = null;
  let state,
    focus,
    view = 'month',
    year,
    editing,
    choice,
    workDate,
    toastTimer;
  let undo = [],
    redo = [],
    blocked = '',
    publishing = false,
    submitting = false;
  let queue = Promise.resolve(),
    writes = 0,
    lastTrigger = null;
  const currentRange = () => M.range(focus, view);
  const changeDates = () => M.changeDates(state, currentRange());
  const linked = (id) => Object.values(state.plan.drafts).filter((i) => i === id).length;
  function notice(text) {
    clearTimeout(toastTimer);
    toast.textContent = text;
    toast.hidden = false;
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 3300);
  }
  function render() {
    const el = document.activeElement;
    const restore = app.contains(el) && el.dataset.action ? { ...el.dataset } : null;
    app.innerHTML = V.page(state, {
      focus,
      view,
      mode,
      canUndo: !!undo.length,
      canRedo: !!redo.length,
      saving: writes > 0,
      blocked,
    });
    if (restore) findAction(restore)?.focus({ preventScroll: true });
  }
  function findAction(data) {
    if (!data) return;
    return [...app.querySelectorAll('[data-action]')].find(
      (el) =>
        el.dataset.action === data.action &&
        (!data.mode || el.dataset.mode === data.mode) &&
        (!data.date || el.dataset.date === data.date)
    );
  }
  function open(content) {
    sheet.innerHTML = content;
    if (!sheet.open) sheet.showModal();
    sheet.querySelector('#sheet-title')?.focus({ preventScroll: true });
  }
  function close() {
    review = null;
    if (sheet.open) sheet.close();
    sheet.innerHTML = '';
    findAction(lastTrigger)?.focus({ preventScroll: true });
    lastTrigger = null;
  }
  function fail(error) {
    blocked = error.message || 'Could not save changes. Reload before continuing.';
    close();
    render();
  }
  async function start() {
    try {
      state = await api.load();
      focus = M.today(state.settings.zone);
      render();
    } catch {
      app.innerHTML =
        '<div class="loading">Could not open this schedule. No changes were made.' +
        V.button('reload', 'Reload', 'secondary') +
        '</div>';
    }
  }
  // Render a tap immediately. Serialize saves against the last confirmed revision.
  // Never replace a newer local draft with an older response or silently merge tabs.
  function change(plan, remember = true) {
    if (blocked || publishing || submitting) return;
    M.validatePlan(plan, state.receipts, state.plan);
    if (remember) {
      undo.push({ plan: state.plan, focus, view });
      if (undo.length > 80) undo.shift();
      redo = [];
    }
    state.plan = plan;
    writes++;
    render();
    queue = queue.then(async () => {
      try {
        if (!blocked) {
          const saved = await api.save(plan, state.revision);
          const keys = ['zone', 'target', 'enabled'];
          if (keys.some((k) => saved.settings[k] !== state.settings[k]))
            throw new Error(
              'Calendar settings changed. Reload and review the destination and times again.'
            );
          state.revision = saved.revision;
          if (saved.settings.ephemeral !== state.settings.ephemeral) {
            state.settings = saved.settings;
            render();
          }
        }
      } catch (e) {
        fail(e);
      } finally {
        // A background save must not replace the element under the next tap.
        if (--writes === 0) {
          const indicator = app.querySelector('.saving');
          if (indicator) indicator.textContent = '';
        }
      }
    });
  }
  function go(date, nextView = view) {
    if (Number(date.slice(0, 4)) < 1901 || Number(date.slice(0, 4)) > 2198) return;
    focus = date;
    view = nextView;
    render();
  }
  function travel(from, to) {
    if (!from.length || blocked) return;
    const target = from.pop();
    to.push({ plan: state.plan, focus, view });
    focus = target.focus;
    view = target.view;
    change(target.plan, false);
  }
  function cycle(date, clear = false) {
    if (blocked) return;
    const old = state.receipts[date];
    if (old && (!state.settings.enabled || !M.editable(state, date))) return launchDay(date);
    if (!old && !state.plan.presets.length) return open(V.presets(state.plan));
    if (clear && (old ? M.isRemoval(M.pendingEdit(state, date)) : !state.plan.drafts[date])) return;
    focus = date;
    change(M.cycle(state, date, clear));
    const d = V.getDay(state, date);
    announce.textContent = [V.shortDay(date), d.p?.name, d.text, V.statusName(d)]
      .filter(Boolean)
      .join(', ');
  }
  function launchEditor(id) {
    const n = state.plan.presets.length;
    const preset = state.plan.presets.find((p) => p.id === id);
    editing = preset
      ? { ...preset }
      : {
          id: Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
            b.toString(16).padStart(2, '0')
          ).join(''),
          name: '',
          start: '08:00',
          end: '17:00',
          location: '',
          color: M.PALETTE[n % M.PALETTE.length],
          icon: M.ICONS[n % M.ICONS.length],
        };
    open(V.edit(editing, !preset, linked(editing.id)));
    updateEditor();
  }
  function updateEditor() {
    const form = sheet.querySelector('form');
    if (!form) return;
    const fields = form.elements;
    if (fields.color) {
      editing.color = fields.color.value;
      for (const el of sheet.querySelectorAll('[data-color]'))
        el.setAttribute('aria-pressed', String(editing.color === el.dataset.color));
      const custom = sheet.querySelector('.custom');
      custom.style.cssText = M.PALETTE.includes(editing.color)
        ? ''
        : V.tones(editing.color) + ';background:var(--tint);color:var(--ink);outline:2px solid var(--base)';
    }
    const mins = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
    const a = fields.start.value,
      b = fields.end.value;
    sheet.querySelector('#duration').textContent =
      !a || !b
        ? 'Choose start and end times.'
        : a === b
          ? '24 hours · Ends the following day'
          : V.duration((mins(b) - mins(a) + 1440) % 1440) +
            (b < a ? ' · Ends the following day' : ' · Same day');
    if (!fields.color) {
      const err = sheet.querySelector('#form-error');
      const apply = sheet.querySelector('#apply-day');
      const old = state.receipts[workDate];
      try {
        const p = fieldValues(form);
        const span = M.interval(workDate, p, state.settings.zone);
        const day = span.finish.date;
        const finish = V.hour(span.finish.time);
        sheet.querySelector('#duration').textContent =
          V.duration(span.minutes) + ' · Ends ' + V.shortDay(day) + ' at ' + finish;
        err.textContent = '';
        apply.disabled =
          !state.settings.enabled ||
          Boolean(
            old &&
            old.start === span.start &&
            old.end === span.end &&
            p.name === old.preset.name &&
            p.location === old.preset.location
          );
      } catch (e) {
        err.textContent = e.message;
        apply.disabled = true;
      }
      if (old) sheet.querySelector('#stage-day').disabled = apply.disabled;
    }
  }
  function saveEditor(event) {
    event.preventDefault();
    if (blocked) return;
    const fields = new FormData(event.target);
    const p = { ...editing };
    for (const k of ['name', 'location', 'color', 'start', 'end']) p[k] = String(fields.get(k)).trim();
    const plan = M.copy(state.plan);
    const i = plan.presets.findIndex((x) => x.id === p.id);
    if (i === -1) plan.presets.push(p);
    else plan.presets[i] = p;
    try {
      M.validatePlan(plan, state.receipts, state.plan);
      change(plan);
      open(V.presets(plan));
    } catch (e) {
      sheet.querySelector('#form-error').textContent = e.message;
    }
  }
  function launchDay(date, chosen) {
    const old = state.receipts[date];
    if (blocked) return;
    if (old && !M.editable(state, date)) return open(V.limited(state, date));
    const p = chosen || V.getDay(state, date).p || old?.preset || state.plan.presets[0];
    if (!p) return open(V.presets(state.plan));
    if (M.range(focus, view).visible.includes(date)) {
      focus = date;
      render();
    }
    workDate = date;
    choice = { ...p };
    open(V.one(state, date, choice));
    updateEditor();
  }
  function fieldValues(form) {
    const p = { ...choice };
    for (const k of ['start', 'end', 'location']) p[k] = form.elements[k].value.trim();
    M.validatePlan({ presets: [p], drafts: {} });
    M.interval(workDate, p, state.settings.zone);
    return p;
  }
  function dayError(e) {
    const err = sheet.querySelector('#form-error');
    if (err) err.textContent = e.message;
  }
  function saveDay(asDraft) {
    try {
      const p = fieldValues(sheet.querySelector('form'));
      const date = workDate;
      if (asDraft) {
        const plan = M.copy(state.plan);
        if (state.receipts[date]) {
          const { target, zone } = state.settings;
          M.prepare(state, { action: 'replace', date, preset: p, revision: state.revision, target, zone });
          (plan.pending ??= {})[date] = p;
          change(plan);
          close();
          notice(V.shortDay(date) + ' · Edit saved for review');
          return;
        }
        const template = plan.presets.find((item) => item.id === p.id);
        plan.drafts[date] =
          template && ['name', 'color', 'start', 'end', 'location'].every((k) => template[k] === p[k])
            ? p.id
            : p;
        change(plan);
        close();
        return;
      }
      return commitDay(state.receipts[date] ? 'replace' : 'add', date, p);
    } catch (e) {
      dayError(e);
    }
  }
  async function reviewPeriod() {
    if (blocked || !state.settings.enabled) return;
    submitting = true;
    await queue;
    submitting = false;
    if (blocked) return;
    const period = currentRange();
    review = M.reviewChanges(state, period);
    if (review.length) open(V.reviewPeriod(state, period, view, review));
  }
  async function sendPeriod() {
    if (
      blocked ||
      !sheet.open ||
      !review?.length ||
      review.some((row) => row.error) ||
      publishing ||
      submitting ||
      !state.settings.enabled
    )
      return;
    // Freeze the exact review. Reuse the single-date, revision-checked route.
    // Never accept a newly added draft or change the destination mid-batch.
    const batch = review;
    review = null;
    publishing = true;
    let index = 0;
    try {
      const revision = batch[0].input.revision;
      if (revision !== state.revision) throw new Error('The schedule changed. Review it again.');
      for (const { input } of batch) M.prepare(state, input);
      undo = [];
      redo = [];
      for (const { input } of batch) {
        const { date } = input;
        open(V.progress(index + 1, batch.length, date));
        const operation = { ...input, revision: revision + index };
        M.prepare(state, operation);
        const updated = await api.commit(operation);
        const saved = updated.receipts[date];
        // A verified removal clears the receipt. An uncertain removal retains
        // a locked receipt and must stop the batch just like a failed update.
        const confirmed =
          input.action === 'remove'
            ? !Object.hasOwn(updated.receipts, date)
            : M.editable(updated, date) && ['submitted', 'simulated'].includes(saved.status);
        if (
          updated.revision !== operation.revision + 1 ||
          !confirmed ||
          updated.plan.drafts[date] ||
          updated.plan.pending?.[date] ||
          updated.settings.target !== input.target ||
          updated.settings.zone !== input.zone ||
          !updated.settings.enabled
        )
          throw new Error('The calendar could not confirm the full change.');
        state = updated;
        index++;
      }
      render();
      close();
      notice(
        V.count(index, 'change') + (state.settings.demo ? ' simulated · Demo only' : ' sent to calendar')
      );
    } catch (e) {
      // A lost response may still represent a completed write. Never replay it.
      try {
        state = await api.load();
        undo = [];
        redo = [];
        render();
        open(V.stopped(batch, index, e.message));
      } catch {
        fail(
          new Error(
            'Stopped after ' +
              V.count(index, 'confirmed change') +
              '. Reload and check the calendar before continuing.'
          )
        );
      }
    } finally {
      publishing = false;
    }
  }
  async function commitDay(action, date, preset) {
    if (blocked || publishing || submitting || !state.settings.enabled) return;
    submitting = true;
    const { target, zone } = state.settings;
    await queue;
    submitting = false;
    if (blocked || !sheet.open) return;
    const input = { action, date, preset, revision: state.revision, target, zone };
    try {
      M.prepare(state, input);
    } catch (e) {
      dayError(e);
      return;
    }
    publishing = true;
    open(
      '<div class="sheet-body" style="padding-top:24px"><h2 id="sheet-title" tabindex="-1">Saving ' +
        V.shortDay(date) +
        '…</h2><p>Keep this window open.</p></div>'
    );
    try {
      state = await api.commit(input);
      undo = [];
      redo = [];
      render();
      if (state.receipts[date]?.status === 'uncertain') open(V.limited(state, date));
      else {
        close();
        const type = { add: 'added', replace: 'updated', remove: 'removed' }[action];
        notice(V.shortDay(date) + ' ' + type + (state.settings.demo ? ' · Demo only' : ''));
      }
    } catch (e) {
      // The client cannot infer whether a write made it to Home Assistant.
      // Reload the durable state. Never resubmit an uncertain operation.
      try {
        const latest = await api.load();
        state = latest;
        undo = [];
        redo = [];
        render();
        if (latest.receipts[date]?.status === 'uncertain') open(V.limited(state, date));
        else
          open(
            V.sheetTitle('Check the schedule') +
              '<div class="sheet-body"><p>' +
              V.esc(e.message) +
              ' Verify the date before trying again.</p></div>'
          );
      } catch {
        fail(new Error('Calendar result unknown. Reload and check Google Calendar before continuing.'));
      }
    } finally {
      publishing = false;
    }
  }
  function submit(event) {
    if (event.target.id === 'preset-form') return saveEditor(event);
    event.preventDefault();
    if (event.target.id === 'one-form') saveDay(false);
  }
  async function reset(sample) {
    if (!state.settings.demo || blocked) return;
    submitting = true;
    await queue;
    submitting = false;
    if (blocked) return;
    try {
      state = await api.reset(sample, state.revision);
      undo = [];
      redo = [];
      close();
      go(M.today(state.settings.zone), 'month');
      notice(sample ? 'Sample schedule restored' : 'Blank demo ready');
    } catch (e) {
      fail(e);
    }
  }
  function action(btn) {
    const { action: a, date, id, color } = btn.dataset;
    if (a === 'reload') return location.reload();
    if (!state || publishing || submitting) return;
    if (app.contains(btn)) lastTrigger = { ...btn.dataset };
    const step = a === 'prev' ? -1 : 1;
    switch (a) {
      case 'theme':
        return setTheme(btn.dataset.mode);
      case 'review-period':
        return reviewPeriod();
      case 'send-period':
        return sendPeriod();
      case 'cycle':
        return cycle(date);
      case 'jump':
        return go(date);
      case 'prev':
      case 'next':
        return go(view === 'week' ? M.plus(focus, 7 * step) : M.moveMonth(focus, step));
      case 'today':
        return go(M.today(state.settings.zone));
      case 'week':
      case 'month':
        return go(focus, a);
      case 'undo':
        return travel(undo, redo);
      case 'redo':
        return travel(redo, undo);
      case 'close':
        return close();
      case 'about':
        return open(V.about(state));
      case 'blank':
      case 'sample':
        return open(
          V.confirmation(
            'Reset demo?',
            'All demo drafts, submissions and presets will be replaced. Your Google Calendar is untouched.',
            'reset-' + a,
            'Reset demo',
            'about'
          )
        );
      case 'reset-blank':
      case 'reset-sample':
        return reset(a === 'reset-sample');
      case 'picker':
        year = Number(focus.slice(0, 4));
        return open(V.picker(year, focus));
      case 'year-prev':
      case 'year-next':
        year += a === 'year-prev' ? -1 : 1;
        return open(V.picker(year, focus));
      case 'go-month':
        close();
        return go(date, 'month');
      case 'presets':
        if (!blocked) open(V.presets(state.plan));
        return;
      case 'add':
      case 'edit':
        return launchEditor(id);
      case 'color':
        sheet.querySelector('form').elements.color.value = color;
        return updateEditor();
      case 'clear':
        return open(
          V.confirmation(
            'Discard changes?',
            'Remove ' +
              V.count(changeDates().length, 'unsent change') +
              ' from this ' +
              view +
              '? Submitted shifts and other dates will stay as they are.',
            'clear-confirm',
            'Discard changes'
          )
        );
      case 'clear-confirm': {
        const plan = M.copy(state.plan);
        for (const d of changeDates()) {
          delete plan.drafts[d];
          if (plan.pending) delete plan.pending[d];
        }
        close();
        change(plan);
        return;
      }
      case 'remove': {
        const n =
          Object.keys(state.plan.drafts).filter((d) => M.draft(state.plan, d)?.id === editing.id).length +
          Object.values(state.plan.pending || {}).filter((p) => p.id === editing.id).length;
        return open(
          V.confirmation(
            'Remove ' + V.esc(editing.name) + '?',
            (n ? 'This also clears ' + V.count(n, 'unsent change') + ' across all months. ' : '') +
              'Submitted shifts stay as they are.',
            'remove-confirm',
            'Remove',
            'presets'
          )
        );
      }
      case 'remove-confirm': {
        const plan = M.copy(state.plan);
        plan.presets = plan.presets.filter((p) => p.id !== editing.id);
        for (const d of Object.keys(plan.drafts))
          if (M.draft(state.plan, d)?.id === editing.id) delete plan.drafts[d];
        for (const [d, p] of Object.entries(plan.pending || {}))
          if (p.id === editing.id) delete plan.pending[d];
        change(plan);
        open(V.presets(plan));
        return;
      }
      case 'more':
        return open(V.more(state, changeDates().length, blocked));
      case 'review': {
        const day = V.getDay(state, date);
        if (blocked || !state.settings.enabled || day.error || (day.receipt ? !day.pending : !day.p))
          return;
        workDate = date;
        choice = day.p ? { ...day.p } : null;
        return open(V.reviewOne(state, day));
      }
      case 'review-edit':
        return launchDay(workDate);
      case 'add-day':
        return commitDay('add', workDate, choice);
      case 'update-day':
        return commitDay('replace', workDate, choice);
      case 'day':
        return launchDay(date);
      case 'choose': {
        const p = state.plan.presets.find((p) => p.id === id) || state.receipts[workDate]?.preset;
        return launchDay(workDate, p);
      }
      case 'discard-edit': {
        if (!M.pendingEdit(state, workDate)) return;
        const plan = M.copy(state.plan);
        delete plan.pending[workDate];
        change(plan);
        close();
        notice('Edit discarded · Calendar unchanged');
        return;
      }
      case 'stage-day':
      case 'save-day':
        return saveDay(true);
      case 'remove-day':
        return open(
          V.confirmation(
            'Remove shift?',
            'Remove the ' +
              state.receipts[workDate].preset.name +
              ' shift on ' +
              V.longDay(workDate) +
              ' from ' +
              state.settings.target +
              '? Only this date will change.',
            'remove-day-confirm',
            'Remove',
            'back-day'
          )
        );
      case 'back-day':
        return launchDay(workDate);
      case 'remove-day-confirm':
        return commitDay('remove', workDate, null);
    }
  }
  document.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-action]');
    if (button && !button.disabled) {
      try {
        action(button);
      } catch (error) {
        notice(error.message);
      }
    } else if (e.target === sheet && !publishing && !submitting) {
      const r = sheet.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
    }
  });
  sheet.addEventListener('submit', submit);
  sheet.addEventListener('input', updateEditor);
  sheet.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!publishing && !submitting) close();
  });
  document.addEventListener('keydown', (e) => {
    if (sheet.open || !state || blocked || publishing) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      return e.shiftKey ? travel(redo, undo) : travel(undo, redo);
    }
    if (e.target.dataset?.action === 'cycle') {
      const date = e.target.dataset.date;
      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        cycle(date, true);
        return;
      }
      const delta = {
        ArrowLeft: -1,
        ArrowRight: 1,
        ArrowUp: -7,
        ArrowDown: 7,
      }[e.key];
      if (delta) {
        e.preventDefault();
        const dest = M.plus(date, delta);
        go(dest);
        findAction({ action: 'cycle', date: dest })?.focus();
      }
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (writes || publishing) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  if (typeof window.setInterval === 'function') {
    window.setInterval(() => {
      const line = document.querySelector('.now-line');
      if (!line || !state) return;
      const time = M.localParts(Date.now(), state.settings.zone);
      const mins = Number(time.time.slice(0, 2)) * 60 + Number(time.time.slice(3));
      if (mins === 0 && !sheet.open) render();
      else line.style.top = mins / 14.4 + '%';
    }, 60000);
  }
  start();
})();
