const { createHash, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const root = path.resolve(__dirname, '../..');
const dist = path.join(root, 'client/dist');

// Identify the running code, including uncommitted edits, without requiring Git.
function fingerprint(serveClient, base = root) {
  const assets = path.join(base, 'client/dist');
  const hash = createHash('sha256');
  function add(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      if (['node_modules', 'test', 'evaluation'].includes(name) || name.startsWith('.')) continue;
      const file = path.join(dir, name);
      const stat = fs.lstatSync(file);
      if (stat.isDirectory()) add(file);
      if (!stat.isFile() || (!file.startsWith(assets) && !/\.(js|json|mts)$/.test(file))) continue;
      hash.update(path.relative(base, file).split(path.sep).join('/') + '\0');
      hash.update(createHash('sha256').update(fs.readFileSync(file)).digest());
    }
  }
  add(path.join(base, 'server'));
  add(path.join(base, 'shared'));
  if (serveClient) {
    fs.accessSync(path.join(assets, 'index.html'));
    add(assets);
  }
  return hash.digest('hex').slice(0, 16);
}

function serve(app, origin) {
  const ws = origin.replace(/^http/, 'ws');
  app.use((req, res, next) => {
    res.set('Content-Security-Policy', [
      "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
      "form-action 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
      "connect-src 'self' " + ws, "worker-src 'self'", "media-src 'self' blob:",
    ].join('; '));
    next();
  });
  app.use(express.static(dist, {
    index: false, cacheControl: false, redirect: false,
    setHeaders(res, file) {
      if (path.dirname(file) === path.join(dist, 'assets'))
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));
  app.get('/{*page}', (req, res, next) => {
    if (!req.accepts('html') || req.path.startsWith('/assets/') || path.extname(req.path)) return next();
    res.sendFile(path.join(dist, 'index.html'), { cacheControl: false });
  });
}

function monitor(app, config, read) {
  if (!config.metricsToken) return;
  const expected = Buffer.from('Bearer ' + config.metricsToken);
  app.get('/api/metrics', async (req, res) => {
    const token = Buffer.from(req.get('Authorization') || '');
    if (token.length !== expected.length || !timingSafeEqual(token, expected))
      return res.status(401).json({ message: 'Monitoring credentials required' });
    res.json(await read());
  });
}
module.exports = { fingerprint, serve, monitor };
