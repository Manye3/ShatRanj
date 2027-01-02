require('dotenv').config({ quiet: true });
const express = require('express');
const { preflight } = require('./config/preflight');
const release = require('./config/release');
const https = require('node:https');
const http = require('node:http');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const { queue } = require('./training/queue');
const settings = require('./config/settings');
const makeSessions = require('./middleware/auth');
const setupSockets = require('./sockets/socketHandler');
const roomManager = require('./game/rooms');
const { createProvider } = require('./utils/provider');
const { aiService } = require('./controllers/aiController');
const engineQueue = require('./utils/engineQueue');
const { limit } = require('./middleware/limits');

async function start(config = settings(), provider = createProvider(process.env)) {
  const app = express();
  const { revision } = preflight(config, config.expectedRevision);
  const certificateExpiry = config.tls && new (require('node:crypto').X509Certificate)(config.tls.cert).validToDate;
  const server = config.tls ? https.createServer(config.tls, app) : http.createServer(app);
  let requests = 0, errors = 0;
  const training = app.locals.training = queue();
  let ready = false;
  const available = () => ready && rooms.owned() && mongoose.connection.readyState === 1;
  if (config.proxy) app.set('trust proxy',config.proxy);
  const isTrustedTransport = req => !config.proxy ||
    (app.get('trust proxy fn')(req.socket.remoteAddress, 0) &&
      (!config.renderHost || req.headers.host === config.renderHost) &&
      req.headers['x-forwarded-proto'] === 'https');
  const allowed = origin => !origin || origin === config.client;
  const corsOptions = { origin: config.client, credentials: true };
  const parseCookies = cookieParser();
  const io = new Server(server, {
    cors: corsOptions, maxHttpBufferSize: 32768,
    allowRequest: (req, cb) => cb(null, isTrustedTransport(req) && allowed(req.headers.origin)),
  });
  io.engine.use(parseCookies);
  app.disable('x-powered-by');
  app.locals.sessions = makeSessions(config, io);
  app.locals.engine = engineQueue();
  app.locals.ai = aiService(provider);
  app.use((req, res, next) => {
    if (config.production && !isTrustedTransport(req) && !['/api/health','/api/ready'].includes(req.path)) {
      return res.status(403).json({message:'HTTPS required'});
    }
    requests++;
    res.once('finish', () => { if (res.statusCode >= 500) errors++; });
    if (config.production) res.set('Strict-Transport-Security', 'max-age=31536000');
    res.set({ 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" });
    if (!allowed(req.headers.origin)) return res.status(403).json({ message: 'Unexpected request origin' });
    if (req.method === 'POST' && !req.is('application/json')) {
      return res.status(415).json({ message: 'Send application/json' });
    }
    next();
  });
  app.use(cors(corsOptions), parseCookies, express.json({ limit: '48kb' }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', revision, rated: available(), uptime: process.uptime() }));
  app.get('/api/ready', (_req, res) => res.status(available() ? 200 : 503).json({ rated: available() }));
  release.monitor(app, config, async () => ({
    revision, certificateExpiry, ready: available(), uptime: process.uptime(), rssBytes: process.memoryUsage().rss,
    sockets: io.engine.clientsCount, requests, errors, rooms: rooms.metrics(),
    training: await training.metrics(), coaching: provider ? provider.usage?.() || 'configured' : 'offline',
  }));
  app.use('/api', limit(300, 60000));
  const sample = require('./training/example')();
  app.get('/api/training/example', (_req,res) => res.json(sample));
  app.use('/api/ai', require('./routes/aiRoutes'));
  // A local guest-only installation has no session to restore.
  if (!config.mongo) app.get('/api/auth/me', (_req,res) => res.status(401).json({ message: 'Guest mode' }));
  app.use('/api', (_req, res, next) => available() ? next() :
    res.set('Retry-After','10').status(503).json({ message: 'Accounts and online matches are offline. Guest bot games are available.' }));
  app.use('/api/auth', require('./routes/authRoutes'));
  app.use('/api/users', require('./routes/userRoutes'));
  app.use('/api/games', require('./routes/gameRoutes'));
  app.use('/api/training', require('./routes/trainingRoutes'));
  app.use('/api', (_req, res) => res.status(404).json({ message: 'Unknown endpoint' }));
  if (config.serveClient) release.serve(app, config.client);
  app.use((_req, res) => res.status(404).json({ message: 'Unknown endpoint' }));
  app.use((err, _req, res, _next) => {
    if (err.code === 11000) return res.status(409).json({ message: 'Username already taken' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Malformed JSON' });
    if (err.status === 413) return res.status(413).json({ message: 'Request too large' });
    if (err.status === 400 || err.status === 503) return res.status(err.status).json({ message: err.message });
    console.error('Request failed:', err.name);
    res.status(available() ? 500 : 503).json({ message: 'Unable to complete request' });
  });

  const transactions = await connectDB(config.mongo, config.production).catch(async err => {
    await mongoose.disconnect();
    throw err;
  });
  const rooms = roomManager(io, transactions, available, config.relay);
  setupSockets(io, rooms, app.locals.sessions, available);
  try {
    if (config.mongo) {
      await rooms.start(config.production);
      ready = true;
      training.start(transactions,available);
    }
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, resolve);
    });
  } catch (err) {
    await drain();
    throw err;
  }

  let closing;
  function close() {
    closing ??= drain();
    return closing;
  }
  async function drain() {
    ready = false;
    try {
      await Promise.all([rooms.close(), training.close(), app.locals.engine.close()]);
    } finally {
      await io.close();
      await mongoose.disconnect();
    }
  }
  return { server, close, revision };
}

if (require.main === module) {
  start().then(({ server, close, revision }) => {
    console.log('ShatRanj listening on', server.address().port, 'build', revision);
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      close().catch(() => { process.exitCode = 1; });
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    process.once('message', message => { if (message === 'shutdown') stop(); });
  }).catch(err => {
    console.error('Startup failed:', err.name === 'Error' ? err.message : err.name);
    process.exit(1);
  });
}
module.exports = { start };
