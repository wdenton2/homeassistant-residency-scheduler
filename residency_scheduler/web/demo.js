// This adapter is the entire persistence layer in the standalone file.
// It contains no transport, tokens, service URLs, or server configuration.
const StorageAdapter = (() => {
  const KEY = 'residency-scheduler:demo:v1';
  const settings = { demo: true, enabled: true, zone: Scheduler.DEFAULT_ZONE, target: 'Local demo' };
  let memory;
  let ephemeral = false;
  function initial(sample) {
    const plan = Scheduler.freshPlan();
    if (sample) {
      const { visible } = Scheduler.range(Scheduler.today(settings.zone), 'month');
      const pattern = [
        'day',
        'day',
        'call',
        null,
        'day',
        null,
        null,
        'day',
        'day',
        'day',
        'night',
        'night',
        null,
        null,
        'day',
        'call',
        null,
        'day',
        'day',
        'full',
        null,
        null,
        'night',
        'night',
        'night',
        null,
        null,
        null,
        'day',
        'day',
        'call',
        'night',
        null,
        'full',
        null,
      ];
      // Align the pattern with weekdays, but keep the first partial week varied.
      for (const [index, date] of visible.entries()) {
        const slot = (index + ((Scheduler.dateOf(visible[0]).getUTCDay() + 6) % 7)) % 35;
        const id = pattern[slot];
        if (id) plan.drafts[date] = id;
      }
      // The current week illustrates an overnight, even across month boundaries.
      const week = Scheduler.range(Scheduler.today(settings.zone), 'week').visible;
      [null, 'day', 'call', 'day', 'night', null, 'full'].forEach((id, i) => {
        if (id) plan.drafts[week[i]] = id;
        else delete plan.drafts[week[i]];
      });
    }
    return { plan, receipts: {}, revision: 0, settings };
  }
  function read() {
    if (!ephemeral) {
      let raw;
      try {
        raw = localStorage.getItem(KEY);
      } catch {
        ephemeral = true;
      }
      if (raw) memory = JSON.parse(raw);
    }
    if (!memory) memory = initial(true);
    Scheduler.validatePlan(memory.plan, memory.receipts);
    for (const r of Object.values(memory.receipts)) r.editable = r.status === 'simulated';
    return Scheduler.copy({ ...memory, settings: { ...settings, ephemeral } });
  }
  function store(next) {
    memory = Scheduler.copy(next);
    if (!ephemeral) {
      try {
        localStorage.setItem(KEY, JSON.stringify(memory));
      } catch {
        ephemeral = true;
      }
    }
    return read();
  }
  function current(revision) {
    const state = read();
    if (state.revision !== revision)
      throw new Error('Another tab changed the schedule. Reload to continue.');
    state.revision++;
    return state;
  }
  return {
    load: read,
    save(plan, revision) {
      const state = current(revision);
      Scheduler.validatePlan(plan, state.receipts);
      return store({ ...state, plan });
    },
    commit(input) {
      const state = read();
      const row = Scheduler.prepare(state, input);
      const date = input.date;
      if (row) {
        const random = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, '0')
        ).join('');
        state.receipts[date] = {
          ...row,
          status: 'simulated',
          editable: true,
          description: Scheduler.description(random),
        };
      } else delete state.receipts[date];
      delete state.plan.drafts[date];
      if (state.plan.pending) delete state.plan.pending[date];
      state.revision++;
      return store(state);
    },
    reset(sample, revision) {
      const state = current(revision);
      return store({ ...initial(sample), revision: state.revision });
    },
  };
})();
