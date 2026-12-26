const { randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

function site(mongo, port = 4173) {
  const dir = mkdtempSync(join(tmpdir(), 'shatranj-tls-'));
  const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
  try {
    execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
      '-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1',
      '-keyout',key,'-out',cert], { windowsHide: true, stdio: 'pipe' });
    return {
      port, host: '127.0.0.1', mongo, production: true, serveClient: true,
      client: 'https://localhost:' + port, secret: randomBytes(32).toString('hex'),
      tls: { key: readFileSync(key), cert: readFileSync(cert) }, metricsToken: randomBytes(32).toString('hex'),
    };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
module.exports = site;
