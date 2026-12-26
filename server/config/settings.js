const { randomBytes } = require('node:crypto');

function settings(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const client = env.CLIENT_URL || 'http://localhost:5173';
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
  return {
    client, production, mongo, port, secret: secret || randomBytes(32).toString('hex'),
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),
  };
}
module.exports = settings;
