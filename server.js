require("dotenv").config();

const express = require("express");
const http = require("http");
const session = require("express-session");
const cookieParser = require("cookie-parser");
const path = require("path");

const { connectRedis } = require("./src/redis/client");
const { router: authRouter, initOIDC } = require("./src/auth/oidc");
const apiRouter = require("./src/routes/api");
const { initWebSocket } = require("./src/socket/handler");
const { httpRateLimit } = require("./src/middleware/rateLimit");

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

const sessionParser = session({
  secret:process.env.SESSION_SECRET,
  resave:false,
  saveUninitialized: false,
  cookie: {
    secure:   false,       // true in prod
    httpOnly: true,
    maxAge:   24 * 60 * 60 * 1000, // 1 day
  },
});

app.set("trust proxy", 1);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(sessionParser);

app.use(httpRateLimit(200, 60000));

app.use(express.static(path.join(__dirname, "public")));

app.use("/auth", authRouter);
app.use("/api",  apiRouter);

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

async function boot() {
  await connectRedis();
  
  //Init OIDC client (required for authentication)
  await initOIDC();

  initWebSocket(server, sessionParser);

  server.listen(PORT, () => {
    console.log(`\n[Server] Running at http://localhost:${PORT}`);
    console.log(`[Server] WebSocket ready`);
    console.log(`[Server] Total checkboxes: ${process.env.TOTAL_CHECKBOXES || 10000}\n`);
  });
}

boot().catch((err) => {
  console.error("[Server] Boot failed:", err);
  process.exit(1);
});