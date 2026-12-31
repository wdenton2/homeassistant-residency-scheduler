'use strict';
const fs = require('node:fs');
const http = require('node:http');
const { Store, settingsFor, homeAssistant, Problem } = require('./store');
const bundle = require('./bundle');

function handler(store) {
  const html = bundle(false);
  return async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    function reply(status, result) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result));
    }
    try {
      if (req.socket.remoteAddress !== '172.30.32.2' || !req.headers['x-remote-user-id'])
        return reply(403, { error: 'Open the scheduler through Home Assistant ingress.' });
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }
      if (req.headers['x-residency-scheduler'] !== '1') return reply(403, { error: 'Invalid request.' });
      if (req.method === 'GET' && req.url === '/api/schedule') return reply(200, store.read());
      if (req.method !== 'POST' || !['/api/schedule', '/api/shift'].includes(req.url))
        return reply(404, { error: 'Unknown route.' });
      if (req.headers['content-type'] !== 'application/json')
        return reply(415, { error: 'Expected JSON.' });
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 524288) return reply(413, { error: 'Schedule is too large.' });
        parts.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(parts).toString('utf8'));
      const result = req.url === '/api/schedule' ? store.save(input) : await store.commit(input);
      return reply(200, result);
    } catch (error) {
      if (error instanceof Problem) return reply(error.status, { error: error.message });
      if (error.code || error instanceof TypeError)
        return reply(500, { error: 'Unable to save. Reload and check the submission history.' });
      return reply(400, { error: error instanceof SyntaxError ? 'Invalid JSON.' : error.message });
    }
  };
}
module.exports = handler;
if (require.main === module) {
  const options = JSON.parse(fs.readFileSync('/data/options.json', 'utf8'));
  const token = process.env.SUPERVISOR_TOKEN;
  const settings = settingsFor(options, token);
  const store = new Store(
    '/data/scheduler.sqlite',
    settings,
    settings.enabled ? homeAssistant(settings.target, token) : null
  );
  const server = http.createServer({ requestTimeout: 15000 }, handler(store));
  server.listen(8099, '0.0.0.0', () =>
    console.log(
      'Scheduler ready via ingress. Calendar changes ' + (settings.enabled ? 'enabled.' : 'disabled.')
    )
  );
  process.on('SIGTERM', () => server.close(() => store.close()));
}
