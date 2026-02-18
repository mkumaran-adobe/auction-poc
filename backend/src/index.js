require("dotenv").config();

const { createDbPool, runMigration, seedCars } = require("./services/dbClient");
const { createRedis } = require("./services/redisClient");
const { createAuctionService } = require("./services/auctionService");
const { buildServer } = require("./server/fastify");
const { startFinalizer } = require("./worker/finalizer");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry(label, fn, { retries = 30, delayMs = 1000 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      console.error(`[bootstrap] ${label} attempt ${attempt}/${retries} failed: ${err.message}`);
      if (attempt < retries) {
        await sleep(delayMs);
      }
    }
  }
  throw lastError;
}

async function bootstrap() {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "0.0.0.0";
  const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
  const dbUrl = process.env.DATABASE_URL || "postgres://auction:auction@localhost:5432/auction";
  const extensionSeconds = Number(process.env.AUCTION_EXTENSION_SECONDS || 60);
  const bidIncrement = Number(process.env.BID_INCREMENT || 2000);

  const db = createDbPool(dbUrl);
  await withRetry("postgres migration", async () => {
    await runMigration(db);
    await seedCars(db);
  });

  const redis = await withRetry("redis connect", () => createRedis(redisUrl));
  const auctionService = await createAuctionService({
    redis,
    db,
    extensionSeconds,
    bidIncrement
  });

  const server = await buildServer({
    auctionService,
    corsOrigin: process.env.CORS_ORIGIN || "*"
  });

  await server.listen({ port, host });
  server.log.info(`backend running on http://${host}:${port}`);

  const stopFinalizer = startFinalizer({
    redis,
    db,
    auctionService,
    wsManager: server.wsManager
  });

  const shutdown = async () => {
    await stopFinalizer();
    await server.close();
    await redis.quit();
    await db.end();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

bootstrap().catch((err) => {
  console.error("[bootstrap] fatal", err);
  process.exit(1);
});
