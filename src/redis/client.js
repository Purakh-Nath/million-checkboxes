const { createClient } = require("redis");

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const BITS_KEY = "checkboxes:bits";
const PUBSUB_CHANNEL = "checkbox:updates";
const TOTAL = parseInt(process.env.TOTAL_CHECKBOXES || "10000", 10);

const client = createClient({
  url: process.env.REDIS_URL,
  socket: {
    tls: process.env.REDIS_URL?.startsWith("rediss://"),
  },
});
client.on("error", (err) => console.error("[Redis] client error:", err));

const subscriber = createClient({ url: REDIS_URL });
subscriber.on("error", (err) =>
  console.error("[Redis] subscriber error:", err),
);

async function connectRedis() {
  await client.connect();
  await subscriber.connect();
  console.log("[Redis] connected");
}

async function getCheckboxState() {
  const buf = await client.getRange(BITS_KEY, 0, -1);
  if (!buf) {
    return Buffer.alloc(Math.ceil(TOTAL / 8), 0);
  }
  return Buffer.from(buf, "binary");
}

async function toggleCheckbox(index) {
  if (index < 0 || index >= TOTAL) throw new Error("Index out of range");
  const current = await client.getBit(BITS_KEY, index);
  const newVal = current === 1 ? 0 : 1;
  await client.setBit(BITS_KEY, index, newVal);
  return newVal;
}

async function setCheckbox(index, value) {
  await client.setBit(BITS_KEY, index, value ? 1 : 0);
}

async function getCheckboxValue(index) {
  return client.getBit(BITS_KEY, index);
}

async function getStateAsBase64() {
  const buf = await getCheckboxState();
  return buf.toString("base64");
}

// Rate limiting helpers

async function checkRateLimit(identifier, windowMs = 1000, maxRequests = 10) {
  const key = `rl:${identifier}`;
  const count = await client.incr(key);

  if (count === 1) {
    await client.pExpire(key, windowMs);
  }

  const ttl = await client.pTTL(key);
  const remaining = Math.max(0, maxRequests - count);

  return {
    allowed: count <= maxRequests,
    remaining,
    resetIn: ttl,
    count,
  };
}

async function getRateLimitCount(identifier) {
  const key = `rl:${identifier}`;
  const val = await client.get(key);
  return parseInt(val || "0", 10);
}

// Pub/Sub helpers

async function publishUpdate(data) {
  await client.publish(PUBSUB_CHANNEL, JSON.stringify(data));
}

async function subscribeToUpdates(handler) {
  await subscriber.subscribe(PUBSUB_CHANNEL, (message) => {
    try {
      handler(JSON.parse(message));
    } catch (e) {
      console.error("[Redis] pubsub parse error:", e);
    }
  });
}

// Connected users tracking

async function addConnectedUser(socketId, userInfo) {
  await client.hSet("connected:users", socketId, JSON.stringify(userInfo));
}

async function removeConnectedUser(socketId) {
  await client.hDel("connected:users", socketId);
}

async function getConnectedCount() {
  return client.hLen("connected:users");
}

module.exports = {
  client,
  subscriber,
  connectRedis,
  getCheckboxState,
  toggleCheckbox,
  setCheckbox,
  getCheckboxValue,
  getStateAsBase64,
  checkRateLimit,
  getRateLimitCount,
  publishUpdate,
  subscribeToUpdates,
  addConnectedUser,
  removeConnectedUser,
  getConnectedCount,
  PUBSUB_CHANNEL,
  TOTAL,
};
