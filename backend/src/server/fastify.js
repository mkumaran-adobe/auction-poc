const Fastify = require("fastify");
const cors = require("@fastify/cors");
const carsRoutes = require("../routes/cars");
const bidRoutes = require("../routes/bids");
const { createWsManager } = require("../ws/wsManager");

async function buildServer({ auctionService, corsOrigin }) {
  const fastify = Fastify({ logger: true });
  await fastify.register(cors, { origin: corsOrigin || "*" });

  fastify.decorate("auctionService", auctionService);
  fastify.decorate("wsManager", null);

  fastify.get("/health", async () => ({ ok: true }));

  await fastify.register(carsRoutes);
  await fastify.register(bidRoutes);

  fastify.addHook("onReady", async () => {
    fastify.wsManager = createWsManager({
      server: fastify.server,
      auctionService
    });
  });

  return fastify;
}

module.exports = {
  buildServer
};
