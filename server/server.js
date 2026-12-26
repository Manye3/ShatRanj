require('dotenv').config({ quiet: true });
const express = require('express');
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
  const revision = release.fingerprint(config.serveClient);
  const server = config.tls ? https.createServer(config.tls, app) : http.createServer(app);
  let requests = 0, errors = 0;
  const training = app.locals.training = queue();
  let ready = false;
  const available = () => ready && mongoose.connection.readyState === 1;
  const allowed = origin => !origin || origin === config.client;
  const corsOptions = { origin: config.client, credentials: true };
  const parseCookies = cookieParser();
  const io = new Server(server, {
    cors: corsOptions, maxHttpBufferSize: 32768,
    allowRequest: (req, cb) => cb(null, allowed(req.headers.origin)),
  });
  io.engine.use(parseCookies);
  app.disable('x-powered-by');
  app.locals.sessions = makeSessions(config, io);
  app.locals.engine = engineQueue();
  app.locals.ai = aiService(provider);
  app.use((req, res, next) => {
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
  release.monitor(app, config, () => ({
    revision, ready: available(), uptime: process.uptime(), rssBytes: process.memoryUsage().rss,
    sockets: io.engine.clientsCount, requests, errors, rooms: rooms.metrics(),
    training: training.metrics(), coaching: provider ? provider.usage?.() || 'configured' : 'offline',
  }));
  app.use('/api', limit(300, 60000));
  app.use('/api/ai', require('./routes/aiRoutes'));
  app.use('/api', (_req, res, next) => available() ? next() :
    res.status(503).json({ message: 'Accounts and online matches are offline. Guest bot games are available.' }));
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
  const rooms = roomManager(io, transactions, available);
  setupSockets(io, rooms, app.locals.sessions, available);
  if (config.mongo) {
    await rooms.start();
    ready = true;
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });

  async function close() {
    ready = false;
    await Promise.all([rooms.close(), training.close()]);
    await app.locals.engine.close();
    await io.close();
    await mongoose.disconnect();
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
