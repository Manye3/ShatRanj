const { io } = require('../../client/node_modules/socket.io-client');
const { randomBytes } = require('node:crypto');
const { start } = require('../server');

const config = { client: 'http://localhost:5173', host: '127.0.0.1', port: 0, secret: randomBytes(32).toString('hex') };
const password = 'local test account only';
async function fixture(mongo, provider = null, relay = null) {
  const app = await start({ ...config, mongo, relay }, provider);
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const clients = clientPool(origin);
  return { ...clients, async close() {
    await app.close();
    clients.close();
  } };
}

function clientPool(origin) {
  const clients = new Set();
  async function api(path, body, cookie, headers = {}) {
    const response = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: await response.json(), retryAfter: response.headers.get('retry-after'),
      cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const register = name => api('auth/register', { username: name, password });
  async function connect(cookie) {
    const s = io(origin, { extraHeaders: cookie ? { cookie } : {}, transports: ['websocket'], reconnection: false });
    clients.add(s);
    s.once('disconnect', () => clients.delete(s));
    s.on('roomState', state => { s.state = state; });
    s.sendAction = (name, data = {}) => s.timeout(6000).emitWithAck(name, {
      roomId: s.state?.roomId, round: s.state?.round, revision: s.state?.revision, ...data,
    });
    await new Promise((resolve, reject) => s.once('connect', resolve).once('connect_error', reject));
    return s;
  }
  return { api, register, connect, close() {
    for (const client of clients) client.close();
  } };
}
module.exports = { fixture, password, config, clientPool };
