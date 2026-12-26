const { randomBytes } = require('node:crypto');
const Room = require('../models/Room');
const { GRACE, RuleError, requireRule, newRound, colorOf, expire, play, position, snapshot, clocks } = require('./match');
const storage = require('./storage');

// Epoch milliseconds survive restarts. Within a process, wall-clock corrections
// must not add or subtract time from an active player's clock.
const timestamp = () => Math.trunc(performance.timeOrigin + performance.now());

function validId(id) {
  return typeof id === 'string' && /^[a-f0-9]{8,16}$/.test(id);
}

function roomManager(io, transactions, available, relay) {
  const rooms = new Map();
  const busy = new Map();
  const tasks = new Map();
  const counters = { rejoined: 0, settlementFailures: 0, checkpointFailures: 0 };
  function metrics() {
    const phases = { waiting: 0, active: 0, settling: 0, finished: 0 };
    for (const { state } of rooms.values()) phases[state.phase]++;
    return { ...counters, phases, writing: tasks.size };
  }
  let stopping = false;
  let timer;

  // Each round has a single writer. Independent games can persist concurrently.
  function queue(id, fn) {
    const previous = tasks.get(id) || Promise.resolve();
    const work = previous.catch(() => {}).then(fn);
    tasks.set(id, work);
    const done = () => { if (tasks.get(id) === work) tasks.delete(id); };
    work.then(done, done);
    return work;
  }

  function reserve(user, id) {
    const conflict = busy.get(user);
    if (conflict && conflict !== id) {
      const err = new RuleError('Finish or resume your existing game first');
      err.resume = conflict;
      throw err;
    }
    busy.set(user, id);
  }

  function release(state) {
    for (const player of Object.values(state.players)) {
      if (player && busy.get(player.id) === state.id) busy.delete(player.id);
    }
  }

  function attach(state) {
    const entry = { state, peers: {}, tick: 0, board: position(state), call: null, retry: 0 };
    rooms.set(state.id, entry);
    if (state.phase !== 'finished') {
      for (const p of Object.values(state.players)) if (p) reserve(p.id, state.id);
    }
    return entry;
  }

  function send(entry, full = true) {
    const frame = snapshot(entry.state, timestamp(), full);
    for (const [color, peer] of Object.entries(entry.peers)) {
      peer.emit('roomState', { ...frame, color });
    }
  }

  function hangup(entry) {
    if (!entry.call) return;
    entry.call = null;
    const { id: roomId, round } = entry.state;
    for (const peer of Object.values(entry.peers)) peer.emit('signal', { roomId, round, data: { kind: 'end' } });
  }

  async function finalize(entry) {
    entry.retry = timestamp() + 2500;
    const finished = await storage.settle(entry.state, transactions).catch(error => {
      counters.settlementFailures++;
      throw error;
    });
    entry.state = finished;
    release(finished);
    send(entry);
    io.to(finished.id).emit('gameOver', { ...finished.end, pgn: finished.pgn, round: finished.round, roomId: finished.id });
  }

  async function commit(entry, next, full = true) {
    next.revision++;
    try {
      await storage.save(next);
    } catch (err) {
      counters.checkpointFailures++;
      entry.board = position(entry.state);
      throw err;
    }
    entry.state = next;
    if (next.phase === 'settling') {
      hangup(entry);
      send(entry);
      await finalize(entry);
    } else send(entry, full);
  }

  async function create(socket, { timeControl }) {
    const user = socket.data.player;
    let id;
    do { id = randomBytes(8).toString('hex'); } while (rooms.has(id));
    const state = newRound(id, storage.roundId(), timeControl, user, timestamp());
    reserve(user.id, id);
    try {
      await storage.save(state);
      attach(state);
      return { roomId: id, timeControl };
    } catch (err) {
      release(state);
      throw err;
    }
  }

  function detach(entry, color, socket) {
    if (entry.peers[color] !== socket) return;
    hangup(entry);
    delete entry.peers[color];
    socket.leave(entry.state.id);
    socket.data.roomId = null;
  }

  function leave(socket, explicit) {
    const id = socket.data.roomId;
    if (!id) return Promise.resolve();
    const now = timestamp();
    return queue(id, async () => {
      const entry = rooms.get(id);
      if (!entry || stopping) return;
      const { state } = entry;
      const color = colorOf(state, socket.data.player.id);
      if (!color || entry.peers[color] !== socket) return;
      detach(entry, color, socket);
      if (state.phase === 'waiting' && explicit) {
        await Room.deleteOne({ _id: id });
        rooms.delete(id);
        release(state);
      } else if (state.phase === 'active') {
        const next = structuredClone(state);
        if (!expire(next, now)) next.offline[color] = now + GRACE;
        // Keep the deadline locally even when the disconnect coincides with a DB outage.
        state.offline[color] = now + GRACE;
        await commit(entry, next);
      } else if (state.phase === 'finished' && state.votes.includes(color)) {
        const next = structuredClone(state);
        next.votes = next.votes.filter(c => c !== color);
        await commit(entry, next);
      }
    });
  }

  async function join(socket, id) {
    requireRule(validId(id), 'Invalid room code');
    if (socket.data.roomId && socket.data.roomId !== id) await leave(socket, true);
    const user = socket.data.player;
    return queue(id, async () => {
      const entry = rooms.get(id);
      const now = timestamp();
      requireRule(entry && (!entry.state.expires || entry.state.expires > now), 'Room not found or expired');
      let next = structuredClone(entry.state);
      if (expire(next, now)) {
        await commit(entry, next);
        next = structuredClone(entry.state);
      }
      let color = colorOf(next, user.id);
      if (!color) {
        requireRule(next.phase === 'waiting' && !next.players.b, 'Room is full');
        requireRule(entry.peers.w?.connected, 'The host has not entered yet. Try again shortly.');
        reserve(user.id, id);
        try {
          const [white, black] = await Promise.all([storage.account(next.players.w.id), storage.account(user.id)]);
          requireRule(entry.peers.w?.connected && socket.connected, 'Player disconnected');
          next = newRound(id, next.round, next.timeControl, white, timestamp(), black);
          color = 'b';
          await commit(entry, next);
        } catch (err) {
          if (busy.get(user.id) === id) busy.delete(user.id);
          throw err;
        }
      } else if (next.phase === 'active' && next.offline[color] !== null) {
        next.offline[color] = null;
        await commit(entry, next);
        counters.rejoined++;
      }
      const old = entry.peers[color];
      if (old && old !== socket) {
        detach(entry, color, old);
        old.emit('seatReplaced', { roomId: id });
      }
      socket.data.roomId = id;
      entry.peers[color] = socket;
      socket.join(id);
      if (!socket.connected) {
        leave(socket, false).catch(report);
        return;
      }
      socket.emit('roomState', { ...snapshot(entry.state, timestamp()), color });
      return { roomId: id };
    });
  }

  async function rematch(entry, color) {
    const next = structuredClone(entry.state);
    requireRule(next.phase === 'finished' && next.expires > timestamp(), 'Rematch unavailable');
    requireRule(entry.peers.w?.connected && entry.peers.b?.connected, 'Opponent is not connected');
    requireRule(!next.votes.includes(color), 'Already requested');
    next.votes.push(color);
    if (next.votes.length < 2) return commit(entry, next);
    const ids = [next.players.b.id, next.players.w.id];
    try {
      ids.forEach(id => reserve(id, next.id));
      const [white, black] = await Promise.all(ids.map(storage.account));
      const start = newRound(next.id, storage.roundId(), next.timeControl, white, timestamp(), black);
      start.revision = 1;
      await storage.save(start);
      entry.state = start;
      entry.board = position(start);
      entry.peers = { w: entry.peers.b, b: entry.peers.w };
      send(entry);
    } catch (err) {
      release(next);
      throw err;
    }
  }

  function signal(entry, color, payload) {
    const other = entry.peers[color === 'w' ? 'b' : 'w'];
    requireRule(payload && entry.state.phase === 'active' && other?.connected, 'Call unavailable');
    const { kind, sdp, candidate } = payload;
    if (kind === 'end') return hangup(entry);
    if (kind === 'invite') {
      requireRule(!entry.call, 'Call already pending');
      entry.call = { caller: color, issued: new Set(), accepted: false, until: timestamp() + 30000 };
    } else if (kind === 'accept') {
      requireRule(entry.call && entry.call.caller !== color && !entry.call.accepted && timestamp() < entry.call.until, 'No invitation');
      entry.call.accepted = true;
    } else {
      requireRule(entry.call?.accepted, 'Call not accepted');
      const offer = entry.call.caller === color;
      requireRule((kind === 'sdp' && sdp?.type === (offer ? 'offer' : 'answer') &&
        typeof sdp.sdp === 'string') || (kind === 'ice' && typeof candidate?.candidate === 'string'), 'Invalid call data');
    }
    other.emit('signal', { roomId: entry.state.id, round: entry.state.round, data: payload });
  }

  function action(socket, event, data) {
    const id = data.roomId;
    const now = timestamp();
    requireRule(validId(id) && socket.data.roomId === id, 'Join this room first');
    return queue(id, async () => {
      const entry = rooms.get(id);
      const state = entry?.state;
      const color = state && colorOf(state, socket.data.player.id);
      requireRule(color && entry.peers[color] === socket && socket.connected, 'Seat is unavailable');
      requireRule(data.round === state.round, 'Round has changed');
      if (event === 'callRelay') {
        const call = entry.call;
        requireRule(state.phase === 'active' && call && !call.issued.has(color) &&
          (call.accepted || (call.caller !== color && timestamp() < call.until)), 'No active call invitation');
        call.issued.add(color);
        return relay ? { relay: relay() } : {};
      }
      if (event === 'signal') return signal(entry, color, data.data);
      if (event === 'sendMessage') {
        requireRule(typeof data.text === 'string' && data.text.trim().length && data.text.length <= 500, 'Enter 1–500 characters');
        io.to(id).emit('chatMessage', {
          roomId: id, round: state.round, username: state.players[color].username,
          text: data.text.trim(), timestamp: new Date().toISOString(),
        });
        return;
      }
      if (event === 'requestRematch') return rematch(entry, color);
      if (data.revision !== state.revision) {
        socket.emit('roomState', { ...snapshot(state, now), color });
        throw new RuleError('Position changed. Try again.');
      }
      const next = structuredClone(state);
      play(next, color, event, data, now, entry.board);
      await commit(entry, next, event !== 'makeMove');
    });
  }

  function report(err) {
    console.error('Room operation failed:', err.name);
  }

  function tick() {
    const now = timestamp();
    if (!available() || stopping) return;
    for (const [id, entry] of rooms) {
      if (tasks.has(id)) continue;
      const room = entry.state;
      if (room.expires && now >= room.expires) {
        io.to(id).emit('roomExpired', { roomId: id });
        for (const [seat, peer] of Object.entries(entry.peers)) detach(entry, seat, peer);
        rooms.delete(id);
        release(room);
      } else if (room.phase === 'settling' && now >= entry.retry) {
        queue(id, () => finalize(entry)).catch(report);
      } else if (room.phase === 'active') {
        if (entry.call && !entry.call.accepted && now >= entry.call.until) hangup(entry);
        if (now >= Math.min(room.since + room.clock[room.turn], room.offline.w ?? Infinity, room.offline.b ?? Infinity)) {
          queue(id, async () => {
            const next = structuredClone(entry.state);
            if (expire(next, now)) await commit(entry, next);
          }).catch(report);
        } else if (now - entry.tick >= 1000) {
          entry.tick = now;
          const t = clocks(room, now);
          io.to(id).emit('clockTick', { roomId: id, round: room.round, revision: room.revision,
            whiteTimeMs: t.w, blackTimeMs: t.b });
        }
      }
    }
  }

  async function start() {
    for await (const record of Room.find({}).lean().cursor()) {
      const state = record.state;
      if (state.expires && state.expires <= timestamp()) continue;
      const entry = attach(state);
      if (state.phase === 'settling') await finalize(entry);
      else if (state.phase === 'active') {
        const next = structuredClone(state);
        if (!expire(next, timestamp())) {
          for (const color of ['w','b']) next.offline[color] ??= timestamp() + GRACE;
        }
        await commit(entry, next);
      }
    }
    timer = setInterval(tick, 100);
  }

  async function close() {
    stopping = true;
    clearInterval(timer);
    await Promise.allSettled(tasks.values());
  }
  return { start, create, join, action, leave, close, metrics };
}

module.exports = roomManager;
