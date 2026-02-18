# Car Auction POC Platform

Two replaceable apps:

- `frontend/`: static Preact client (ES modules, no build tools)
- `backend/`: Node 20 Fastify API + WS + Redis + Postgres

This POC implements **private per-user bidding bases** with strict +₹2,000 increments.

## Quick start (Docker)

From repo root:

```bash
docker-compose up --build
```

Stop all containers:

```bash
docker-compose down
```

Services:

- Frontend: `http://localhost:8080`
- Backend API + WS: `http://localhost:3000` and `ws://localhost:3000/ws`
- Redis: `localhost:6379`
- Postgres: `localhost:5432`

## Key bidding model

- Every user has a private base per car: `auction:{carId}:user:{userId}:base`
- If user never bid, base defaults to `cars.starting_price`
- One click increments that user by exactly `₹2,000`
- Server does **not** allow jumping from global high or from another user's amount

Public info:

- auction lifecycle/activity and `expiresAt`
- highest bid amount is not sent to clients in this version

Private info:

- `userBase` is private to that user and returned only in private channels

## Privacy guarantees in this POC

- No endpoint returns all user bases
- WS public broadcasts never include others' personal base values
- Private base is sent only to that user's socket (`type: "private"`) or their own POST response (`newBase`)

## Frontend behavior

On car page:

1. Creates local session (`userId`, `displayName`)
2. Subscribes via WS with `{ op:"subscribe", carId, userId }`
3. Receives:
   - Public snapshot (`expiresAt`)
   - Private `userBase` and private UI state hints (`tone`, `label`)
4. Bid button sends only `{ userId }` to `POST /cars/:id/bids`

Color logic:

- Computed privately by backend and sent only to each user
- Tie rule: if multiple users share same top amount, first user who reached it stays green

Button text always suggests: `Place Bid ₹ <userBase + 2000>`.

## Backend API

- `GET /cars`
- `GET /cars/:id`
- `POST /cars/:id/bids` with body `{ userId }`

See `backend/README.md` for full API/WS payloads and Lua notes.

## Run apps independently

### Backend only

```bash
cd backend
npm install
npm start
```

### Frontend only

```bash
npx serve frontend
```

Then set backend target in `frontend/config.js`:

```js
export const API_BASE = "http://localhost:3000";
export const WS_BASE = "ws://localhost:3000";
```

This keeps frontend and backend replaceable.

## Security notes (POC)

- Backend currently trusts client-provided `userId` (for demo only)
- TODO: replace with real auth and identity binding
- TODO: use stronger distributed locking (e.g. RedLock) in production
