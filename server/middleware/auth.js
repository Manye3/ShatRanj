const jwt = require('jsonwebtoken');
const { randomUUID } = require('node:crypto');
const Session = require('../models/Session');
const User = require('../models/User');

const WEEK = 7 * 24 * 60 * 60;
const claims = { issuer: 'shatranj', audience: 'player' };

function sessions({ production, secret }, io) {
  const cookie = { httpOnly: true, secure: production, sameSite: 'lax', path: '/' };

  function verify(token) {
    if (!token) return null;
    try {
      return jwt.verify(token, secret, { ...claims, algorithms: ['HS256'] });
    } catch { return null; }
  }

  async function identify(token) {
    const id = verify(token);
    if (!id?.jti) return null;
    const session = await Session.findOne({ _id: id.jti, userId: id.sub, expiresAt: { $gt: new Date() } }).lean();
    if (!session) return null;
    const user = await User.findById(session.userId);
    return user && { ...user.toPublic(), id: user.id, session: id.jti, expires: id.exp * 1000 };
  }

  async function revoke(token) {
    const id = verify(token);
    if (!id?.jti) return;
    await Session.deleteOne({ _id: id.jti });
    io.in('session:' + id.jti).disconnectSockets(true);
  }

  async function create(req, res, user) {
    await revoke(req.cookies.token);
    const sid = randomUUID();
    const token = jwt.sign({}, secret, {
      ...claims, jwtid: sid, subject: user.id, algorithm: 'HS256', expiresIn: WEEK,
    });
    await Session.create({ _id: sid, userId: user.id, expiresAt: new Date(Date.now() + WEEK * 1000) });
    res.cookie('token', token, { ...cookie, maxAge: WEEK * 1000 });
  }

  return { identify, revoke, create, cookie };
}
module.exports = sessions;
