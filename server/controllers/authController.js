const User = require('../models/User');
const bcrypt = require('bcrypt');

const handle = /^[a-zA-Z0-9_-]{3,20}$/;
const dummyHash = bcrypt.hashSync('account timing placeholder', 10);

function validCredentials(body, registering) {
  if (!body || typeof body.username !== 'string' || typeof body.password !== 'string') return false;
  const name = body.username.trim();
  const bytes = Buffer.byteLength(body.password);
  if (!name || name.length > 20 || !bytes || bytes > 72) return false;
  return !registering || (handle.test(name) && name.toLowerCase() !== 'leaderboard' &&
    [...body.password].length >= 15 && body.password.trim().length > 0);
}

async function register(req, res) {
  if (!validCredentials(req.body, true)) {
    return res.status(400).json({ message: 'Use 3–20 letters, digits, _ or - and a password of at least 15 characters (up to 72 bytes). The name leaderboard is reserved.' });
  }
  const username = req.body.username.trim();
  const user = await User.create({ username, passwordHash: req.body.password });
  await req.app.locals.sessions.create(req, res, user);
  res.status(201).json(user.toPublic());
}

async function login(req, res) {
  if (!validCredentials(req.body, false)) return res.status(400).json({ message: 'Check username and password length.' });
  const user = await User.findOne({ username: req.body.username.trim() }).select('+passwordHash');
  const valid = await bcrypt.compare(req.body.password, user?.passwordHash || dummyHash);
  if (!valid || !user) return res.status(401).json({ message: 'Invalid credentials' });
  await req.app.locals.sessions.create(req, res, user);
  res.json(user.toPublic());
}

async function logout(req, res) {
  const { revoke, cookie } = req.app.locals.sessions;
  await revoke(req.cookies.token);
  res.clearCookie('token', cookie);
  res.json({ message: 'Logged out' });
}

async function me(req, res) {
  const player = await req.app.locals.sessions.identify(req.cookies.token);
  if (!player) return res.status(401).json({ message: 'Sign in to continue' });
  const { session: _session, expires: _expires, ...user } = player;
  res.json(user);
}

module.exports = { register, login, logout, me, validCredentials };
