async function bidRoutes(fastify) {
  fastify.post("/cars/:id/bids", async (request, reply) => {
    const { userId } = request.body || {};
    if (!userId || typeof userId !== "string") {
      return reply.code(400).send({
        error: "INVALID_USER",
        message: "userId is required for POC flow."
      });
    }

    const result = await fastify.auctionService.placeIncrementBid(request.params.id, userId);
    if (result.statusCode !== 200) {
      return reply.code(result.statusCode).send(result.body);
    }

    const payload = result.body;
    await fastify.wsManager.broadcastBid(request.params.id, userId, payload.expiresAt);

    return reply.code(200).send({
      accepted: true,
      eventId: payload.eventId,
      newBase: payload.newBase,
      tone: payload.tone,
      label: payload.label
    });
  });

  fastify.post("/cars/:id/reset", async (request, reply) => {
    const result = await fastify.auctionService.resetAuction(request.params.id);
    if (result.statusCode !== 200) {
      return reply.code(result.statusCode).send(result.body);
    }

    fastify.wsManager.broadcastPublic(request.params.id, {
      type: "auction:reset",
      carId: String(request.params.id),
      open: true,
      expiresAt: null
    });
    await fastify.wsManager.refreshPrivateStates(request.params.id);
    return reply.code(200).send({ ok: true });
  });
}

module.exports = bidRoutes;
