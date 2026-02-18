function parseFields(rawFields) {
  const out = {};
  for (const [k, v] of Object.entries(rawFields)) {
    out[k] = v;
  }
  return out;
}

async function persistStreamBids({ redis, db, carIds }) {
  for (const carId of carIds) {
    const streamKey = `auction:${carId}:events`;
    const offsetKey = `worker:persist:last:${carId}`;
    const lastId = (await redis.get(offsetKey)) || "0-0";
    const messages = await redis.xRange(streamKey, `(${lastId}`, "+", { COUNT: 200 });
    if (!messages.length) {
      continue;
    }

    let newOffset = lastId;
    for (const message of messages) {
      const payload = parseFields(message.message);
      if (payload.type === "bid") {
        await db.query(
          `INSERT INTO bids (event_id, car_id, user_id, amount, public_high, created_at)
           VALUES ($1, $2, $3, $4, $5, TO_TIMESTAMP($6::double precision / 1000.0))
           ON CONFLICT (event_id) DO NOTHING`,
          [
            message.id,
            payload.carId,
            payload.userId,
            Number(payload.userBase || payload.amountPublic),
            Number(payload.amountPublic),
            Number(payload.serverTs)
          ]
        );
      }
      newOffset = message.id;
    }
    await redis.set(offsetKey, newOffset);
  }
}

async function closeExpiredAuctions({ redis, auctionService, wsManager }) {
  const now = Date.now();
  const dueAuctionIds = await redis.zRangeByScore("auctions:expiry", 0, now);
  if (!dueAuctionIds.length) {
    return;
  }

  for (const auctionId of dueAuctionIds) {
    const lockKey = `auction:${auctionId}:finalize:lock`;
    const gotLock = await redis.set(lockKey, String(now), { NX: true, PX: 3000 });
    if (!gotLock) {
      continue;
    }

    try {
      const expiresAt = Number(await redis.hGet(`auction:${auctionId}:meta`, "expiresAt") || 0);
      const isOpen = (await redis.hGet(`auction:${auctionId}:meta`, "open")) !== "0";
      if (!isOpen) {
        await redis.zRem("auctions:expiry", auctionId);
        continue;
      }

      if (expiresAt > now) {
        continue;
      }

      const winnerUserId = (await redis.get(`auction:${auctionId}:leaderUser`)) || "";
      const closedAt = Date.now();
      await redis.hSet(
        `auction:${auctionId}:meta`,
        "open",
        "0",
        "winnerUserId",
        String(winnerUserId),
        "closedAt",
        String(closedAt)
      );
      await redis.zRem("auctions:expiry", auctionId);

      await redis.xAdd(`auction:${auctionId}:events`, "*", {
        type: "auction:closed",
        carId: String(auctionId),
        winnerUserId: String(winnerUserId),
        closedAt: String(closedAt)
      });

      wsManager.broadcastPublic(String(auctionId), {
        type: "auction:closed",
        carId: String(auctionId),
        winnerUserId: String(winnerUserId),
        closedAt
      });
    } finally {
      await redis.del(lockKey);
    }
  }
}

function startFinalizer({ redis, db, auctionService, wsManager }) {
  let closed = false;
  let carIds = [];

  async function refreshCars() {
    const cars = await auctionService.listCars();
    carIds = cars.map((car) => String(car.id));
  }

  async function loop() {
    if (closed) {
      return;
    }
    try {
      if (!carIds.length) {
        await refreshCars();
      }
      await persistStreamBids({ redis, db, carIds });
      await closeExpiredAuctions({ redis, auctionService, wsManager });
    } catch (err) {
      console.error("[finalizer] loop error", err.message);
    } finally {
      setTimeout(loop, 1000);
    }
  }

  refreshCars()
    .then(loop)
    .catch((err) => {
      console.error("[finalizer] startup error", err.message);
      setTimeout(loop, 1000);
    });

  return async () => {
    closed = true;
  };
}

module.exports = {
  startFinalizer
};
