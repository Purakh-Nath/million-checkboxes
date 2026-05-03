const WebSocket = require("ws");
const { parse } = require("url");
const cookie = require("cookie");

const {
  toggleCheckbox,
  getStateAsBase64,
  publishUpdate,
  subscribeToUpdates,
  addConnectedUser,
  removeConnectedUser,
  getConnectedCount,
  TOTAL,
} = require("../redis/client");

const { socketRateLimit, burstRateLimit } = require("../middleware/rateLimit");

const clients = new Map();
let nextSocketId = 1;

function initWebSocket(server, sessionParser) {
  const wss = new WebSocket.Server({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    sessionParser(req, {}, () => {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    });
  });
  subscribeToUpdates((data) => {
    broadcast({ type: "update", ...data });
  });

  // new connection
  wss.on("connection", async (ws, req) => {
    const socketId = `sock_${nextSocketId++}`;
    const user     = req.session?.user || null;
    const isAuthed = !!req.session?.authenticated;

    // register this client
    clients.set(socketId, { ws, user, isAuthed });
    await addConnectedUser(socketId, {
      id:     user?.id || socketId,
      name:   user?.name || "Anonymous",
      authed: isAuthed,
    });

    console.log(`[WS] Connected: ${socketId} | authed: ${isAuthed} | user: ${user?.name || "anon"}`);

    try {
      const [state64, onlineCount] = await Promise.all([
        getStateAsBase64(),
        getConnectedCount(),
      ]);

      send(ws, {
        type:        "init",
        state:       state64,
        total:       TOTAL,
        onlineCount,
        socketId,
        user:        user ? { name: user.name, picture: user.picture } : null,
        isAuthed,
      });
    } catch (err) {
      console.error("[WS] Init error:", err);
    }

    broadcastOnlineCount();

    ws.on("message", async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return send(ws, { type: "error", message: "Invalid JSON", code: "BAD_MSG" });
      }

      switch (msg.type) {

        case "toggle": {
          if (!isAuthed) {
            return send(ws, {
              type:    "error",
              message: "Login required to toggle checkboxes",
              code:    "AUTH_REQUIRED",
            });
          }

          const index = parseInt(msg.index, 10);
          if (isNaN(index) || index < 0 || index >= TOTAL) {
            return send(ws, { type: "error", message: "Invalid index", code: "BAD_INDEX" });
          }

          // burst rate limit (3 per 100ms)
          const identifier = user?.id || socketId;
          const burst = await burstRateLimit(identifier);
          if (!burst.allowed) {
            return send(ws, {
              type:    "rateLimit",
              message: "Slow down!",
              resetIn: burst.resetIn,
            });
          }

          // rate limit (10 per second)
          const rl = await socketRateLimit(identifier, 10, 1000);
          if (!rl.allowed) {
            return send(ws, {
              type:    "rateLimit",
              message: "Too many toggles. Please wait.",
              resetIn: rl.resetIn,
            });
          }

          // Toggle in Redis
          try {
            const newValue = await toggleCheckbox(index);

            // Publish to all server instances via Redis Pub/Sub
            await publishUpdate({
              index,
              value: newValue,
              by:    user?.name || "Anonymous",
            });
          } catch (err) {
            console.error("[WS] Toggle error:", err);
            send(ws, { type: "error", message: "Server error", code: "SERVER_ERROR" });
          }
          break;
        }

        case "ping":
          send(ws, { type: "pong" });
          break;

        default:
          send(ws, { type: "error", message: "Unknown message type", code: "UNKNOWN" });
      }
    });

    ws.on("close", async () => {
      clients.delete(socketId);
      await removeConnectedUser(socketId);
      console.log(`[WS] Disconnected: ${socketId}`);
      broadcastOnlineCount();
    });

    ws.on("error", (err) => {
      console.error(`[WS] Error on ${socketId}:`, err.message);
    });
  });

  return wss;
}

// helpers

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function broadcast(data) {
  const msg = JSON.stringify(data);
  clients.forEach(({ ws }) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
    }
  });
}

async function broadcastOnlineCount() {
  const count = await getConnectedCount();
  broadcast({ type: "online", count });
}

module.exports = { initWebSocket };