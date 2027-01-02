const { bucket } = require('../middleware/limits');
const { RuleError, requireRule } = require('../game/match');

function setupSockets(io, rooms, sessions, available) {
  const roomLimit = bucket(8, 60000);
  const relayLimit = bucket(6, 60000);
  const chatLimit = bucket(8, 5000);
  io.use(async (socket, next) => {
    if (!available()) return next(Error('Rated play is unavailable'));
    try {
      const user = await sessions.identify(socket.request.cookies?.token);
      if (!user) return next(Error('Sign in to play'));
      socket.data.player = user;
      next();
    } catch { next(Error('Session unavailable')); }
  });

  io.on('connection', socket => {
    const player = socket.data.player;
    socket.join('session:' + player.session);
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, player.expires - Date.now()));
    const consume = bucket(80, 5000);
    let pending = 0;

    function on(name, handler) {
      socket.on(name, async (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : result => {
          if (!result.ok) socket.emit('error', result);
        };
        if (pending >= 16 || !consume(player.id)) return reply({ ok: false, message: 'Slow down and try again' });
        pending++;
        // Dispatch synchronously into the room queue so later events and
        // expiry ticks cannot overtake an already received move or join.
        try {
          requireRule(socket.connected && available() && Date.now() < player.expires, 'Session unavailable');
          requireRule(payload && typeof payload === 'object' && !Array.isArray(payload), 'Invalid event');
          if (name === 'createRoom') requireRule(roomLimit(player.id), 'Too many rooms');
          if (name === 'callRelay') requireRule(relayLimit(player.id), 'Please wait before calling again');
          if (name === 'sendMessage') requireRule(chatLimit(player.id), 'Please slow down');
          const result = await handler(payload);
          reply({ ok: true, ...result });
        } catch (err) {
          if (!(err instanceof RuleError)) console.error('Socket operation failed:', name, err.name);
          reply({ ok: false, message: err instanceof RuleError ? err.message : 'Game update unconfirmed. Reconnect to refresh.', resume: err.resume });
        } finally { pending--; }
      });
    }

    on('createRoom', async data => {
      const result = await rooms.create(socket, data);
      socket.emit('roomCreated', result);
      return result;
    });
    on('joinRoom', data => rooms.join(socket, data.roomId));
    on('leaveRoom', data => (data.roomId === socket.data.roomId || data.roomId === socket.data.joining)
      && rooms.leave(socket, true, data.roomId));
    for (const action of ['makeMove','resign','offerDraw','withdrawDraw','acceptDraw','declineDraw','requestRematch','signal','callRelay','sendMessage']) {
      on(action, data => rooms.action(socket, action, data));
    }
    socket.on('disconnect', () => {
      clearTimeout(expiry);
      rooms.leave(socket, false).catch(err => console.error('Disconnect persistence failed:', err.name));
    });
  });
}
module.exports = setupSockets;
