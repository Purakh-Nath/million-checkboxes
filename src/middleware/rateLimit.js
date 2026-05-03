const { checkRateLimit } = require("../redis/client");

function httpRateLimit(maxReq = 100, windowMs = 60000) {
  return async (req, res, next) => {
    const ip  = req.ip || req.connection?.remoteAddress || "unknown";
    const key = `http:${ip}`;

    const result = await checkRateLimit(key, windowMs, maxReq);
    //rate limit headers
    res.setHeader("X-RateLimit-Limit",     maxReq);
    res.setHeader("X-RateLimit-Remaining", result.remaining);
    res.setHeader("X-RateLimit-Reset",     Math.ceil(result.resetIn / 1000));

    if (!result.allowed) {
      return res.status(429).json({
        error: "Too many requests",
        retryAfter: Math.ceil(result.resetIn / 1000),
      });
    }
    next();
  };
}

async function socketRateLimit(identifier, maxReq = 10, windowMs = 1000) {
  const key = `ws:${identifier}`;
  return checkRateLimit(key, windowMs, maxReq);
}

async function burstRateLimit(identifier) {
  const key = `burst:${identifier}`;
  return checkRateLimit(key, 100, 3);
}

module.exports = { httpRateLimit, socketRateLimit, burstRateLimit };