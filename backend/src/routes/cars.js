async function carsRoutes(fastify) {
  fastify.get("/cars", async () => {
    const cars = await fastify.auctionService.listCars();
    const withPublic = await Promise.all(
      cars.map(async (car) => {
        const publicState = await fastify.auctionService.getPublicState(car.id, car.starting_price);
        return {
          ...car,
          expiresAt: publicState.expiresAt,
          open: publicState.open
        };
      })
    );
    return { cars: withPublic };
  });

  fastify.get("/cars/:id", async (request, reply) => {
    const car = await fastify.auctionService.getCarById(request.params.id);
    if (!car) {
      return reply.code(404).send({ error: "CAR_NOT_FOUND" });
    }

    await fastify.auctionService.ensureAuctionTimer(car.id);
    const publicState = await fastify.auctionService.getPublicState(car.id, car.starting_price);
    return {
      car: {
        ...car,
        expiresAt: publicState.expiresAt,
        open: publicState.open,
        winnerUserId: publicState.winnerUserId,
        closedAt: publicState.closedAt
      }
    };
  });
}

module.exports = carsRoutes;
