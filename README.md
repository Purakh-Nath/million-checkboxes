# million-checkboxes

## Project Overview

million-checkboxes is a Node.js backend for a real-time collaborative checkbox grid. It stores checkbox state in Redis as a compact bitfield, publishes updates through Redis pub/sub, and broadcasts live changes to connected browser clients over WebSocket.

The system is designed for large shared checkbox boards where multiple users can toggle values and see changes in real time while enforcing authentication and rate limits.

## Tech Stack

- Node.js
- Express
- Redis
- OpenID Connect via `openid-client`
- Session-based auth with `express-session`
- WebSocket using `ws`
- Static frontend assets served from `public`

## Features Implemented

Authentication

- OpenID Connect login flow
- Session storage for authenticated users
- `/auth/login`, `/auth/callback`, `/auth/logout`, `/auth/me`

Real-time collaboration

- WebSocket server for live updates
- Initial state sent on connection
- Broadcast of toggle events to all connected clients
- Connected user count broadcast

Redis-backed state

- Checkbox grid stored in Redis bitfield under key `checkboxes:bits`
- Pub/sub channel `checkbox:updates`
- Connected user tracking in Redis hash `connected:users`
- Rate limit counters stored in Redis keys

API and access control

- `/api/state` returns current checkbox state and online count
- `/api/stats` returns active connection count
- `/api/toggle` requires authentication
- Protected toggle action with per-user and per-connection rate limits

Performance and protection

- Global HTTP rate limiting middleware
- Route-specific rate limiting for toggle requests
- WebSocket burst and sustained request limits

## How to Run Locally

1. Clone the repository

```bash
git clone <repo-url>
cd million-checkboxes
```

2. Install dependencies

```bash
npm install
```

3. Create environment file

```bash
copy env.example .env
```

4. Edit `.env` with your values

5. Start Redis locally

6. Start the server

```bash
npm run start
```

For development with automatic restart:

```bash
npm run dev
```

## Environment Variables

- `PORT` = HTTP port for the Express server
- `SESSION_SECRET` = secret used by `express-session`
- `REDIS_URL` = Redis connection URL
- `OIDC_ISSUER` = OpenID Connect issuer discovery endpoint
- `OIDC_CLIENT_ID` = OIDC client identifier
- `OIDC_CLIENT_SECRET` = OIDC client secret
- `OIDC_REDIRECT_URI` = callback URL for OIDC provider
- `APP_URL` = application URL used by the frontend
- `TOTAL_CHECKBOXES` = total number of checkbox entries in the grid

Example format:

```text
PORT=3000
SESSION_SECRET=your_session_secret_here
REDIS_URL=redis://localhost:6379
OIDC_ISSUER=https://accounts.google.com
OIDC_CLIENT_ID=your_client_id
OIDC_CLIENT_SECRET=your_client_secret
OIDC_REDIRECT_URI=http://localhost:3000/auth/callback
APP_URL=http://localhost:3000
TOTAL_CHECKBOXES=10000
```

## Redis Setup Instructions

Redis is used for application state, pub/sub, connected user tracking, and rate limiting.

- Checkbox state is stored as a bitfield in `checkboxes:bits`
- Updates are published on channel `checkbox:updates`
- Connected clients are registered in hash `connected:users`
- Rate limiter uses keys prefixed with `rl:`

Install Redis locally or use a managed Redis service. Start the server with Redis available at `REDIS_URL`.

Example local install:

```bash
redis-server
```

If using TLS, set `REDIS_URL` with `rediss://` and the code enables TLS on the Redis socket.

## Authentication Flow

1. Client requests `/auth/login`
2. Server generates OIDC nonce and state, stores them in session
3. Server redirects user to OIDC provider authorization URL
4. Provider redirects back to `/auth/callback`
5. Server validates callback with `openid-client`
6. User info is requested from the provider
7. Session is populated:
   - `req.session.user` with `id`, `name`, `email`, `picture`
   - `req.session.authenticated = true`
8. User is redirected to `/`

Protected routes

- `requireAuth` middleware checks `req.session.authenticated`
- If not authenticated, API returns 401
- `/api/toggle` requires authentication

Session handling

- `express-session` stores session cookie
- `cookie-parser` parses cookies
- WebSocket upgrade requests pass through the same session parser

## WebSocket Flow

Connection setup

- Server uses `ws` and upgrades HTTP requests
- `sessionParser` is applied during upgrade to attach session data
- Each socket is assigned a unique `socketId`

Initial handshake

- On connection, server sends:
  - `type: init`
  - `state` as base64-encoded Redis bitfield
  - `total`
  - `onlineCount`
  - `socketId`
  - `user` details if authenticated
  - `isAuthed`

Event handling

- Client sends JSON messages
- Supported message types:
  - `toggle` to toggle a checkbox
  - `ping` to receive `pong`
- Unknown or invalid messages return error responses

Broadcasts

- Server subscribes to Redis channel `checkbox:updates`
- On publish, server broadcasts `type: update` to all clients
- Online count is broadcast on connection and disconnect via `type: online`

Connected user tracking

- Each socket registers in Redis hash `connected:users`
- Count is obtained with `hLen`
- Removal occurs on socket close

## Rate Limiting Logic

HTTP rate limiting

- Global middleware on all routes
- Key is `http:<ip>`
- Default limit in server bootstrap:
  - 200 requests per 60 seconds
- Response headers:
  - `X-RateLimit-Limit`
  - `X-RateLimit-Remaining`
  - `X-RateLimit-Reset`
- Exceeded response:
  - `429 Too many requests`

Route-specific toggle rate limit

- `/api/toggle` uses `httpRateLimit(20, 1000)` on the route
- Additional Redis check for per-user toggle actions:
  - limit of 10 per 1000 ms per user
- If exceeded, returns `429` with `resetIn`

WebSocket rate limiting

- `burstRateLimit` uses key `burst:<identifier>`
- Enforces 3 toggle messages per 100 ms
- `socketRateLimit` uses key `ws:<identifier>`
- Enforces 10 toggle messages per 1000 ms
- If exceeded, socket client receives `type: rateLimit`

Redis-backed rate limiter

- Uses `INCR` on `rl:<identifier>`
- Sets expiry via `pExpire`
- Calculates `remaining` and `resetIn`
- Shared by HTTP and WebSocket logic for consistent enforcement