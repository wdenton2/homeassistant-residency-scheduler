const StorageAdapter = (() => {
  async function request(path, data) {
    const res = await fetch('./api/' + path, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Residency-Scheduler': '1' },
      body: data ? JSON.stringify(data) : undefined,
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Could not load the schedule.');
    return result;
  }
  return {
    load: () => request('schedule'),
    save: (plan, revision) => request('schedule', { plan, revision }),
    commit: (input) => request('shift', input),
  };
})();
