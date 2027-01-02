const { randomBytes } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const acquire = require('./owner');
const Room = require('../models/Room');
const { GRACE, RuleError, requireRule, newRound, colorOf, expire, play, position, snapshot, clocks } = require('./match');
const storage = require('./storage');

// Epoch milliseconds survive restarts. Within a process, wall-clock corrections
// must not add or subtract time from an active player's clock.
const serverTime = () => Math.trunc(performance.timeOrigin + performance.now());

function validId(id) {
  return typeof id === 'string' && /^[a-f0-9]{8,16}$/.test(id);
}

function roomManager(io, transactions, available, relay, timestamp = serverTime) {
  const rooms = new Map();
  const busy = new Map();
  const tasks = new Map();
  const counters = { rejoined: 0, settlementFailures: 0, checkpointFailures: 0, recovered: 0 };
  function metrics() {
    const phases = { waiting: 0, active: 0, settling: 0, finished: 0 };
    for (const { state } of rooms.values()) phases[state.phase]++;
    return { ...counters, phases, writing: tasks.size };
  }
  let stopping = false;
  let timer, owner;
  const owned = () => !stopping && Boolean(owner?.current());
  function requireSession(socket) {
    requireRule(socket.connected && available() && Date.now() < socket.data.player.expires, 'Session unavailable');
  }

  // Each round has a single writer. Independent games can persist concurrently.
  function queue(id, fn) {
    const previous = tasks.get(id) || Promise.resolve();
    const work = previous.catch(() => {}).then(async ()=>{
      if (!owned()) throw new RuleError('Room owner unavailable');
      const entry = rooms.get(id);
      if (entry?.cancelling) await cancelWaiting(entry);
      else if (entry?.pending) await persist(entry,true);
      return fn();
    });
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
    if (state.phase !== 'finished') {
      for (const p of Object.values(state.players)) if (p) reserve(p.id, state.id);
    }
    rooms.set(state.id,entry);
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
    const finished = await storage.settle(entry.state, transactions, owner.generation).catch(error => {
      counters.settlementFailures++;
      throw error;
    });
    if (!owner.current()) throw Error('Room owner changed');
    entry.state = finished;
    release(finished);
    send(entry);
    io.to(finished.id).emit('gameOver', { ...finished.end, pgn: finished.pgn, round: finished.round, roomId: finished.id });
  }

  // A stalled driver call can fail after MongoDB committed it. Keep the
  // exact transition until we can verify it or retry the same guarded write.
  async function persist(entry, retry = false) {
    const { next, full, initial } = entry.pending;
    const previous = initial ? null : entry.state;
    let recovered = retry;
    try {
      await storage.save(next,previous,owner,transactions);
    } catch (err) {
      counters.checkpointFailures++;
      entry.retry = timestamp() + 1000;
      const saved = await storage.read(next.id,owner.generation);
      if (!isDeepStrictEqual(saved,next)) throw err;
      recovered = true;
    }
    if (!owner.current()) throw Error('Room owner changed');
    entry.pending = null;
    if (previous && previous.round !== next.round) {
      entry.peers = { w:entry.peers.b, b:entry.peers.w };
      entry.board = position(next);
    }
    if (recovered) {
      counters.recovered++;
      entry.board = position(next);
    }
    entry.state = next;
    if (initial) return;
    if (next.phase === 'settling') {
      hangup(entry);
      send(entry);
      await finalize(entry);
    } else {
      send(entry,full || recovered);
    }
  }

  async function commit(entry, next, full = true) {
    next.revision = next.round === entry.state.round ? entry.state.revision + 1 : 1;
    entry.pending = { next, full };
    await persist(entry);
  }

  function create(socket, { timeControl }) {
    const user = socket.data.player;
    let id;
    do { id = randomBytes(8).toString('hex'); } while (rooms.has(id) || tasks.has(id));
    return queue(id,async ()=>{
      requireSession(socket);
      const state = newRound(id, storage.roundId(), timeControl, user, timestamp());
      const entry = attach(state);
      entry.pending = { next:state, initial:true };
      await persist(entry);
      return { roomId: id, timeControl };
    });
  }

  function detach(entry, color, socket) {
    if (entry.peers[color] !== socket) return;
    hangup(entry);
    delete entry.peers[color];
    socket.leave(entry.state.id);
    socket.data.roomId = null;
  }

  async function cancelWaiting(entry) {
    entry.cancelling = true;
    entry.retry = timestamp() + 1000;
    await storage.cancel(entry.state,owner);
    rooms.delete(entry.state.id);
    release(entry.state);
  }

  function leave(socket, explicit, id = socket.data.roomId) {
    if (!validId(id) || stopping) return Promise.resolve();
    const now = timestamp();
    return queue(id, async () => {
      const entry = rooms.get(id);
      if (!entry) return;
      const { state } = entry;
      const color = colorOf(state, socket.data.player.id);
      if (!color || entry.peers[color] !== socket) return;
      detach(entry, color, socket);
      if (state.phase === 'waiting' && explicit) {
        await cancelWaiting(entry);
      } else if (state.phase === 'active') {
        const next = structuredClone(state);
        if (!expire(next, now)) next.offline[color] = now + GRACE;
        await commit(entry, next);
      } else if (state.phase === 'finished' && state.votes.includes(color)) {
        const next = structuredClone(state);
        next.votes = next.votes.filter(c => c !== color);
        await commit(entry, next);
      }
    });
  }

  // Queue both halves of a room switch immediately. Waiting for a previous
  // socket handler before enqueuing a join lets a later expiry overtake it.
  async function join(socket, id) {
    const received = timestamp();
    requireRule(validId(id), 'Invalid room code');
    requireRule(!socket.data.joining, 'A join is already in progress');
    socket.data.joining = id;
    const departing = socket.data.roomId && socket.data.roomId !== id
      ? leave(socket,true).catch(error=>error) : null;
    try {
      return await queue(id,async ()=>{
        const failure = await departing;
        if (failure) throw failure;
        requireSession(socket);
        return enter(socket,id,received);
      });
    } finally {
      socket.data.joining = null;
    }
  }

  async function enter(socket, id, now) {
    const user = socket.data.player;
    const entry = rooms.get(id);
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
        if (!entry.pending && busy.get(user.id) === id) busy.delete(user.id);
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
    return { roomId:id };
  }

  async function rematch(entry, color, now) {
    const next = structuredClone(entry.state);
    requireRule(next.phase === 'finished' && next.expires > now, 'Rematch unavailable');
    requireRule(entry.peers.w?.connected && entry.peers.b?.connected, 'Opponent is not connected');
    requireRule(!next.votes.includes(color), 'Already requested');
    next.votes.push(color);
    if (next.votes.length < 2) return commit(entry, next);
    const ids = [next.players.b.id, next.players.w.id];
    try {
      ids.forEach(id => reserve(id, next.id));
      const [white, black] = await Promise.all(ids.map(storage.account));
      const start = newRound(next.id, storage.roundId(), next.timeControl, white, timestamp(), black);
      start.roundNumber = (next.roundNumber ?? 0) + 1;
      await commit(entry,start);
    } catch (err) {
      if (!entry.pending) release(next);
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
    requireRule(validId(id) && (socket.data.roomId === id || socket.data.joining === id), 'Join this room first');
    return queue(id, async () => {
      const entry = rooms.get(id);
      requireSession(socket);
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
      // The two players can vote on the same finished frame simultaneously.
      const pairedVote = event === 'requestRematch' && state.phase === 'finished' &&
        state.votes.length === 1 && !state.votes.includes(color) && data.revision === state.revision - 1;
      if (data.revision !== state.revision && !pairedVote) {
        socket.emit('roomState', { ...snapshot(state, timestamp()), color });
        throw new RuleError('Position changed. Try again.');
      }
      if (event === 'requestRematch') return rematch(entry, color, now);
      // play replaces the clock, last move and end record. It never mutates
      // shared nested state. Keep the committed snapshot intact until the ack.
      const next = { ...state };
      play(next, color, event, data, now, entry.board);
      await commit(entry, next, event !== 'makeMove');
    });
  }

  function report(err) {
    console.error('Room operation failed:', err.name);
  }

  function tick() {
    const now = timestamp();
    if (!available() || !owned()) return;
    for (const [id, entry] of rooms) {
      if (tasks.has(id)) continue;
      if (entry.pending || entry.cancelling) {
        if (now >= entry.retry) queue(id,()=>{}).catch(report);
        continue;
      }
      const room = entry.state;
      if (room.expires && now >= room.expires) {
        io.to(id).emit('roomExpired', { roomId: id });
        for (const [seat, peer] of Object.entries(entry.peers)) detach(entry, seat, peer);
        rooms.delete(id);
        release(room);
      } else if (room.phase === 'settling' && now >= entry.retry) {
        queue(id, () => finalize(entry)).catch(report);
      } else if (room.phase === 'active') {
        // A disconnect may have raced a failed write or lease renewal.
        const absent = ['w','b'].filter(c=>room.offline[c] === null && !entry.peers[c]?.connected);
        if (absent.length) {
          queue(id,async ()=>{
            const next = structuredClone(entry.state);
            if (!expire(next,now)) for (const c of absent) next.offline[c] = now + GRACE;
            await commit(entry,next);
          }).catch(report);
          continue;
        }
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

  async function start(waitForExpiry = false) {
    owner = await acquire(waitForExpiry);
    try {
      for await (const record of Room.find({generation:owner.generation}).lean().cursor()) {
        const state = record.state;
        const now = timestamp();
        if (state.expires && state.expires <= now) continue;
        const entry = attach(state);
        if (state.phase === 'settling') await finalize(entry);
        else if (state.phase === 'active') {
          const next = structuredClone(state);
          if (!expire(next,now)) {
            for (const color of ['w','b']) next.offline[color] ??= now + GRACE;
          }
          await commit(entry,next);
        } else if (state.phase === 'finished' && state.votes.length) {
          await commit(entry,{ ...state, votes:[] });
        }
      }
      if (!owned()) throw Error('Room owner expired while restoring games');
      timer = setInterval(tick,100);
    } catch (err) {
      await close();
      throw err;
    }
  }

  async function close() {
    stopping = true;
    clearInterval(timer);
    await Promise.allSettled(tasks.values());
    await owner?.close();
  }
  return { start, create, join, action, leave, close, metrics, owned };
}

module.exports = roomManager;
