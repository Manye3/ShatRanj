const configureRelay = require('./relay');
const { isIP } = require('node:net');
const { readFileSync } = require('node:fs');
const { randomBytes } = require('node:crypto');

function settings(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const render = production && env.RENDER === 'true' && env.RENDER_SERVICE_TYPE === 'web';
  if (render && !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(env.RENDER_EXTERNAL_URL || ''))
    throw Error('Render web services require an HTTPS RENDER_EXTERNAL_URL');
  const client = env.CLIENT_URL || (render ? env.RENDER_EXTERNAL_URL : 'http://localhost:5173');
  const origin = new URL(client);
  if (origin.origin !== client || !['https:', 'http:'].includes(origin.protocol) ||
      (production && origin.protocol !== 'https:')) throw Error('Set CLIENT_URL to an exact origin (HTTPS in production)');
  const mongo = env.MONGO_URI?.trim();
  if (!mongo && production) throw Error('MONGO_URI is required in production');
  const port = Number(env.PORT || 4000);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw Error('Invalid PORT');
  const secret = env.JWT_SECRET;
  if ((secret || mongo || production) && (!secret || Buffer.byteLength(secret) < 32 ||
      /your-super-secret|change[-_ ]?me|example|placeholder/i.test(secret))) {
    throw Error('Set JWT_SECRET to a randomly generated secret of at least 32 bytes');
  }
  if (!!env.TLS_KEY_FILE !== !!env.TLS_CERT_FILE) throw Error('Both TLS files are required');
  const tls = env.TLS_KEY_FILE && { key: readFileSync(env.TLS_KEY_FILE), cert: readFileSync(env.TLS_CERT_FILE) };
  if (tls && origin.protocol !== 'https:') throw Error('Use an HTTPS client with TLS');
  const proxy = env.TRUSTED_PROXY_IP?.trim();
  if (proxy && (!isIP(proxy) || tls)) throw Error('Configure either direct TLS or one trusted proxy IP');
  if (render && (tls || proxy)) throw Error('Do not combine Render ingress with a second proxy or TLS listener');
  if (production && !render && !tls && !proxy) throw Error('Set both TLS files or TRUSTED_PROXY_IP for an HTTPS ingress');
  if (env.SERVE_CLIENT && !['true','false'].includes(env.SERVE_CLIENT)) throw Error('SERVE_CLIENT must be true or false');
  const metricsToken = env.METRICS_TOKEN?.trim();
  if (metricsToken && (metricsToken.length < 32 || metricsToken === secret))
    throw Error('Use a separate monitoring token of at least 32 characters');
  return {
    // The Render edge terminates TLS. Only trust the immediate forwarding hop.
    tls, proxy: render ? 1 : proxy, renderHost: render ? origin.host : undefined,
    relay: configureRelay(env), expectedRevision: env.EXPECTED_REVISION, metricsToken, serveClient: env.SERVE_CLIENT === 'true',
    client, production, mongo, port, secret: secret || randomBytes(32).toString('hex'),
    host: env.HOST || (production && !proxy ? '0.0.0.0' : '127.0.0.1'),
  };
}
module.exports = settings;
