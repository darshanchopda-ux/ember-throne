// Small in-memory per-IP rate limiter (fixed window). Good enough for a single-process hackathon server.
export function rateLimit({ windowMs, max, key = 'global' }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [ip, rec] of hits) if (rec.reset <= now) hits.delete(ip);
  }, windowMs);
  timer.unref();

  return function limiter(req, res, next) {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    let rec = hits.get(ip);
    if (!rec || rec.reset <= now) {
      rec = { count: 0, reset: now + windowMs };
      hits.set(ip, rec);
    }
    rec.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - rec.count)));
    if (rec.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((rec.reset - now) / 1000)));
      return res.status(429).json({ error: 'rate_limited', scope: key });
    }
    next();
  };
}
