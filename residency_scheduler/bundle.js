'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

function bundle(demo) {
  const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8').replace(/\r\n/g, '\n');
  const script = ['model.js', demo ? 'web/demo.js' : 'web/ingress.js', 'web/views.js', 'web/app.js']
    .map(read)
    .join('\n');
  const hash = createHash('sha256').update(script).digest('base64');
  const csp =
    "default-src 'none'; script-src 'sha256-" +
    hash +
    "'; style-src 'unsafe-inline'; img-src data:; connect-src " +
    (demo ? "'none'" : "'self'") +
    "; base-uri 'none'; form-action 'none'; object-src 'none'";
  return read('web/index.html')
    .replace('<!--policy-->', () => '<meta http-equiv="Content-Security-Policy" content="' + csp + '">')
    .replace('<!--styles-->', () => '<style>' + read('web/style.css') + '</style>')
    .replace('<!--scripts-->', () => '<script>' + script + '</script>');
}
module.exports = bundle;
if (require.main === module) {
  const output = process.argv[2] || 'Residency-Scheduler-Demo.html';
  fs.writeFileSync(output, bundle(true));
  console.log('Built offline demo at ' + output);
}
