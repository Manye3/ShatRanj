// A bounded token bucket. This server has one room owner and one process.
function bucket(capacity, windowMs, maxKeys = 10000) {
  const entries = new Map();
  return (key, now = Date.now()) => {
    const old = entries.get(key);
    const available = old ? Math.min(capacity, old.tokens + (now - old.at) * capacity / windowMs) : capacity;
    if (available < 1) return false;
    if (!old && entries.size >= maxKeys) entries.delete(entries.keys().next().value);
    entries.set(key, { tokens: available - 1, at: now });
    return true;
  };
}

function limit(capacity, ms, identify = req=>req.ip) {
  const consume = bucket(capacity, ms);
  return (req, res, next) => {
    if (consume(identify(req))) return next();
    res.set('Retry-After', String(Math.max(1,Math.ceil(ms / capacity / 1000))));
    res.status(429).json({ message: 'Too many requests. Please wait and retry.' });
  };
}
module.exports = { limit, bucket };
