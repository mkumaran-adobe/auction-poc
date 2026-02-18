const fs = require("node:fs/promises");
const path = require("node:path");
const { evalSha } = require("./redisClient");

function toInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function computeUiState(userBase, currentHigh, leaderUserId, userId, bidIncrement) {
  if (userBase === currentHigh && leaderUserId && leaderUserId === userId) {
    return { tone: "green", label: "You're leading" };
  }
  if (userBase + bidIncrement >= currentHigh) {
    return { tone: "yellow", label: "Next bid will lead" };
  }
  return { tone: "red", label: "Increase bid" };
}

async function createAuctionService({ redis, db, extensionSeconds, bidIncrement }) {
  const luaPath = path.join(__dirname, "../lua/atomicPlaceBid.lua");
  const luaScript = await fs.readFile(luaPath, "utf8");
  let luaSha = await redis.scriptLoad(luaScript);

  async function runLua(args) {
    let result = await evalSha(redis, luaSha, [], args);
    if (result !== null) {
      return result;
    }
    luaSha = await redis.scriptLoad(luaScript);
    return redis.evalSha(luaSha, { keys: [], arguments: args });
  }

  async function getCarById(carId) {
    const data = await db.query("SELECT * FROM cars WHERE id = $1", [carId]);
    return data.rows[0] || null;
  }

  async function listCars() {
    const data = await db.query("SELECT * FROM cars ORDER BY created_at ASC");
    return data.rows;
  }

  async function getUserBase(carId, userId, startingPrice) {
    const key = `auction:${carId}:user:${userId}:base`;
    const base = await redis.get(key);
    return base ? toInt(base, startingPrice) : toInt(startingPrice, 0);
  }

  async function getPublicState(carId, fallbackPrice) {
    const [publicHighRaw, expiresAtRaw, openRaw, winnerUserIdRaw, closedAtRaw] = await Promise.all([
      redis.get(`auction:${carId}:publicHigh`),
      redis.hGet(`auction:${carId}:meta`, "expiresAt"),
      redis.hGet(`auction:${carId}:meta`, "open"),
      redis.hGet(`auction:${carId}:meta`, "winnerUserId"),
      redis.hGet(`auction:${carId}:meta`, "closedAt")
    ]);
    const publicHigh = publicHighRaw ? toInt(publicHighRaw, fallbackPrice) : toInt(fallbackPrice, 0);
    return {
      publicHigh,
      expiresAt: expiresAtRaw ? toInt(expiresAtRaw, 0) : null,
      open: openRaw !== "0",
      winnerUserId: winnerUserIdRaw || null,
      closedAt: closedAtRaw ? toInt(closedAtRaw, 0) : null
    };
  }

  async function ensureAuctionTimer(carId) {
    const metaKey = `auction:${carId}:meta`;
    const [openRaw, expiresAtRaw] = await Promise.all([
      redis.hGet(metaKey, "open"),
      redis.hGet(metaKey, "expiresAt")
    ]);
    if (openRaw === "0" || expiresAtRaw) {
      return;
    }
    const expiresAt = Date.now() + extensionSeconds * 1000;
    await redis.hSet(metaKey, "open", "1", "expiresAt", String(expiresAt));
    await redis.zAdd("auctions:expiry", [{ score: expiresAt, value: String(carId) }]);
  }

  async function getPrivateState(carId, userId) {
    const car = await getCarById(carId);
    if (!car) {
      return null;
    }
    const userBase = await getUserBase(carId, userId, car.starting_price);
    const [publicState, leaderUserId] = await Promise.all([
      getPublicState(carId, car.starting_price),
      redis.get(`auction:${carId}:leaderUser`)
    ]);
    const uiState = computeUiState(userBase, publicState.publicHigh, leaderUserId, userId, bidIncrement);
    return {
      userBase,
      tone: uiState.tone,
      label: uiState.label,
      suggestedAmount: userBase + bidIncrement
    };
  }

  async function placeIncrementBid(carId, userId) {
    const car = await getCarById(carId);
    if (!car) {
      return { statusCode: 404, body: { error: "CAR_NOT_FOUND" } };
    }

    const metaOpen = await redis.hGet(`auction:${carId}:meta`, "open");
    if (metaOpen === "0") {
      return { statusCode: 410, body: { error: "AUCTION_CLOSED" } };
    }

    const userBase = await getUserBase(carId, userId, car.starting_price);
    const nextAmount = userBase + bidIncrement;
    const now = Date.now();

    const luaResult = await runLua([
      String(carId),
      String(userId),
      String(nextAmount),
      String(now),
      String(extensionSeconds),
      String(car.starting_price),
      String(bidIncrement)
    ]);

    const accepted = Array.isArray(luaResult) ? Number(luaResult[0]) === 1 : false;
    if (!accepted) {
      const reason = luaResult[1];
      if (reason === "INVALID_INCREMENT") {
        return {
          statusCode: 400,
          body: {
            error: "INVALID_INCREMENT",
            message: "Bid must be exactly your personal base + 2000."
          }
        };
      }
      if (reason === "AUCTION_CLOSED") {
        return { statusCode: 410, body: { error: "AUCTION_CLOSED" } };
      }
      return {
        statusCode: 409,
        body: {
          accepted: false,
          message: "Bid rejected due to concurrent update. Retry once."
        }
      };
    }

    const newBase = toInt(luaResult[2], nextAmount);
    const publicHigh = toInt(luaResult[3], nextAmount);
    const leaderUserId = await redis.get(`auction:${carId}:leaderUser`);
    const uiState = computeUiState(newBase, publicHigh, leaderUserId, userId, bidIncrement);
    return {
      statusCode: 200,
      body: {
        accepted: true,
        eventId: luaResult[1],
        newBase,
        tone: uiState.tone,
        label: uiState.label,
        expiresAt: toInt(luaResult[4], now + extensionSeconds * 1000)
      }
    };
  }

  async function resetAuction(carId) {
    const car = await getCarById(carId);
    if (!car) {
      return { statusCode: 404, body: { error: "CAR_NOT_FOUND" } };
    }

    const userBaseKeys = [];
    for await (const key of redis.scanIterator({
      MATCH: `auction:${carId}:user:*:base`,
      COUNT: 200
    })) {
      userBaseKeys.push(key);
    }
    if (userBaseKeys.length) {
      await redis.del(userBaseKeys);
    }

    await redis.del(
      `auction:${carId}:bidders`,
      `auction:${carId}:publicHigh`,
      `auction:${carId}:leaderUser`,
      `auction:${carId}:events`
    );
    await redis.hSet(`auction:${carId}:meta`, "open", "1");
    await redis.hDel(`auction:${carId}:meta`, "expiresAt", "winnerUserId", "closedAt");
    await redis.zRem("auctions:expiry", String(carId));
    await db.query("DELETE FROM bids WHERE car_id = $1", [carId]);

    return { statusCode: 200, body: { ok: true } };
  }

  return {
    listCars,
    getCarById,
    getUserBase,
    getPrivateState,
    getPublicState,
    ensureAuctionTimer,
    placeIncrementBid,
    resetAuction,
    bidIncrement,
    extensionSeconds
  };
}

module.exports = {
  createAuctionService
};
