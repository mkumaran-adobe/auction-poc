# Backend (Fastify + WebSocket + Redis + Postgres)

POC auction backend where each user has a **private personal base** per auction:

- Redis key: `auction:{carId}:user:{userId}:base`
- First base for a user is `cars.starting_price`
- Every accepted bid must be exactly `userBase + 2000`
- Highest amount is internal only (not exposed to clients)
- Publicly shared data is auction activity and timer metadata only

## Privacy model

- Server **never broadcasts** arrays of personal user bases.
- WS broadcasts only public events: bid updates and closure events.
- The private base is sent only:
  - In POST response to the caller (`newBase`)
  - In a private WS message to the subscribed socket (`{ type: "private", userBase }`)

## REST API

Base URL: `http://localhost:3000`

- `GET /health`
- `GET /cars`
- `GET /cars/:id`
- `POST /cars/:id/bids`
  - Body: `{ "userId": "user_abc" }`
  - Server computes amount as personal base + 2000 (client does not choose amount)
  - Success: `200 { accepted: true, eventId, newBase }`
  - Invalid increment race/stale: `400 { error: "INVALID_INCREMENT", message }`
  - Closed: `410 { error: "AUCTION_CLOSED" }`
  - Other rejection: `409 { accepted: false, message }`
- `POST /cars/:id/reset`
  - Testing helper to clear auction runtime state (Redis) and stored bids for that car in Postgres
  - Broadcasts `auction:reset` and refreshes private state for connected users

## WebSocket protocol

WS URL: `ws://localhost:3000/ws`

Client subscribe:

```json
{ "op": "subscribe", "carId": "1", "userId": "user_abc" }
```

Server public snapshot:

```json
{ "type": "snapshot", "carId": "1", "expiresAt": 1739898888000, "open": true }
```

Server private base envelope (only to that socket):

```json
{ "type": "private", "carId": "1", "userBase": 202000 }
```

Public bid event broadcast:

```json
{ "type": "bid", "carId": "1", "bidderUserId": "user_abc", "expiresAt": 1739898948000 }
```

Public close event broadcast:

```json
{ "type": "auction:closed", "carId": "1", "winnerUserId": "user_abc", "closedAt": 1739899000000 }
```

## Lua atomic bid rule

`src/lua/atomicPlaceBid.lua` validates atomically:

1. Auction is open
2. Provided amount equals `(stored userBase OR starting_price) + 2000`
3. On success updates:
   - `auction:{id}:user:{userId}:base`
   - `auction:{id}:bidders` zset (for public high calculation)
   - `auction:{id}:publicHigh` (internal only)
   - `auction:{id}:events` stream with public payload only
   - `auctions:expiry` zset with new expiresAt
   - `auction:{id}:leaderUser` only when amount strictly exceeds current high

Tie rule:

- If two or more users have the same highest amount, the user who first reached that amount remains leader (green state).

## Finalizer/worker

`src/worker/finalizer.js`:

- Polls `auctions:expiry`
- Uses short lock (`SET NX PX`) per auction
- Closes auction if still expired and no extension
- Emits stream close event and WS public close event
- Persists stream `bid` events into Postgres `bids` with unique `event_id`

## TODOs for production

- Real authentication and authorization (do not trust raw client `userId`)
- Strong distributed locking (e.g. RedLock)
- Better rate limiting / anti-abuse controls
