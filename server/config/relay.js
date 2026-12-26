const { createHmac, randomBytes } = require('node:crypto');
const { isIP } = require('node:net');

function validUrl(url) {
  const parts = /^(turns?):(\[[\da-fA-F:]+\]|[A-Za-z0-9.-]+)(?::(\d{1,5}))?(?:\?transport=(tcp|udp))?$/.exec(url);
  if (!parts) return false;
  const [, scheme, host, port, transport] = parts;
  if ((port && (+port < 1 || +port > 65535)) || (scheme === 'turns' && transport === 'udp')) return false;
  if (host.startsWith('[')) return isIP(host.slice(1,-1)) === 6;
  if (/^[.\d]+$/.test(host)) return isIP(host) === 4;
  return host.length <= 253 && host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function configureRelay(env) {
  const raw = env.TURN_URLS?.trim();
  const secret = env.TURN_SECRET?.trim();
  if (!raw && !secret) return null;
  const urls = raw?.split(',').map(value => value.trim());
  if (!urls || urls.length > 4 || !urls.every(validUrl)) throw Error('Set TURN_URLS to 1–4 valid TURN URLs');
  if (!secret || secret.length < 32 || [env.JWT_SECRET, env.METRICS_TOKEN?.trim()].includes(secret))
    throw Error('Use a separate random TURN_SECRET of at least 32 characters');

  // coturn REST authentication. No player identity or static password leaves this process.
  return () => {
    const username = Math.floor(Date.now()/1000) + 1800 + ':' + randomBytes(12).toString('hex');
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    return { urls, username, credential };
  };
}

module.exports = configureRelay;
