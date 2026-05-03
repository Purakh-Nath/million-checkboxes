const router = require("express").Router();
const { requireAuth } = require("../middleware/auth");
const { httpRateLimit } = require("../middleware/rateLimit");
const {
  getStateAsBase64,
  toggleCheckbox,
  publishUpdate,
  getConnectedCount,
  checkRateLimit,
  TOTAL,
} = require("../redis/client");

router.get("/state", async (req, res) => {
  try {
    const state = await getStateAsBase64();
    const count = await getConnectedCount();
    res.json({ state, total: TOTAL, onlineCount: count });
  } catch (err) {
    res.status(500).json({ error: "Failed to load state" });
  }
});

router.get("/stats", async (req, res) => {
  try {
    const count = await getConnectedCount();
    res.json({ onlineCount: count, total: TOTAL });
  } catch (err) {
    res.status(500).json({ error: "Failed to load stats" });
  }
});

router.post(
  "/toggle",
  requireAuth,
  httpRateLimit(20, 1000), // 20 per second via HTTP
  async (req, res) => {
    const index = parseInt(req.body?.index, 10);
    if (isNaN(index) || index < 0 || index >= TOTAL) {
      return res.status(400).json({ error: "Invalid index" });
    }
    const userId = req.session.user.id;
    const rl = await checkRateLimit(`http-toggle:${userId}`, 1000, 10);
    if (!rl.allowed) {
      return res
        .status(429)
        .json({ error: "Rate limit exceeded", resetIn: rl.resetIn });
    }

    try {
      const newValue = await toggleCheckbox(index);
      await publishUpdate({
        index,
        value: newValue,
        by: req.session.user.name,
      });
      res.json({ index, value: newValue });
    } catch (err) {
      res.status(500).json({ error: "Toggle failed" });
    }
  },
);

module.exports = router;
