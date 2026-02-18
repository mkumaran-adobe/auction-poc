const { WebSocketServer } = require("ws");

function safeSend(ws, data) {
  if (ws.readyState !== 1) {
    return;
  }
  ws.send(JSON.stringify(data));
}

function createWsManager({ server, auctionService }) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map();

  function addSocketToRoom(carId, ws) {
    if (!rooms.has(carId)) {
      rooms.set(carId, new Set());
    }
    rooms.get(carId).add(ws);
  }

  function removeSocketFromRoom(carId, ws) {
    const room = rooms.get(carId);
    if (!room) {
      return;
    }
    room.delete(ws);
    if (room.size === 0) {
      rooms.delete(carId);
    }
  }

  async function sendInitialState(ws, carId, userId) {
    const car = await auctionService.getCarById(carId);
    if (!car) {
      safeSend(ws, { type: "error", message: "Car not found." });
      return;
    }

    await auctionService.ensureAuctionTimer(carId);
    const publicState = await auctionService.getPublicState(carId, car.starting_price);
    safeSend(ws, {
      type: "snapshot",
      carId,
      expiresAt: publicState.expiresAt,
      open: publicState.open,
      winnerUserId: publicState.winnerUserId,
      closedAt: publicState.closedAt
    });

    await sendPrivateSnapshot(ws, carId, userId);
  }

  async function sendPrivateSnapshot(ws, carId, userId) {
    const privateState = await auctionService.getPrivateState(carId, userId);
    if (!privateState) {
      return;
    }
    safeSend(ws, {
      type: "private",
      carId,
      userBase: privateState.userBase,
      tone: privateState.tone,
      label: privateState.label,
      suggestedAmount: privateState.suggestedAmount
    });
  }

  function broadcastPublic(carId, event) {
    const room = rooms.get(String(carId));
    if (!room) {
      return;
    }
    for (const socket of room) {
      safeSend(socket, event);
    }
  }

  function sendPrivateToUser(carId, userId, payload) {
    const room = rooms.get(String(carId));
    if (!room) {
      return;
    }
    for (const socket of room) {
      if (socket.ctx && socket.ctx.userId === userId) {
        safeSend(socket, payload);
      }
    }
  }

  async function refreshPrivateStates(carId) {
    const room = rooms.get(String(carId));
    if (!room) {
      return;
    }
    await Promise.all(
      [...room].map(async (socket) => {
        if (!socket.ctx) {
          return;
        }
        await sendPrivateSnapshot(socket, socket.ctx.carId, socket.ctx.userId);
      })
    );
  }

  async function broadcastBid(carId, bidderUserId, expiresAt) {
    broadcastPublic(String(carId), {
      type: "bid",
      carId: String(carId),
      bidderUserId: String(bidderUserId),
      expiresAt
    });
    await refreshPrivateStates(String(carId));
  }

  wss.on("connection", (ws) => {
    ws.ctx = null;

    ws.on("message", async (raw) => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch (err) {
        console.error("[ws] invalid message", err.message);
        safeSend(ws, { type: "error", message: "Invalid JSON" });
        return;
      }

      if (message.op === "subscribe") {
        const carId = String(message.carId || "");
        const userId = String(message.userId || "");
        if (!carId || !userId) {
          safeSend(ws, { type: "error", message: "carId and userId required." });
          return;
        }

        if (ws.ctx) {
          removeSocketFromRoom(ws.ctx.carId, ws);
        }
        ws.ctx = { carId, userId };
        addSocketToRoom(carId, ws);
        await sendInitialState(ws, carId, userId);
      }
    });

    ws.on("close", () => {
      if (ws.ctx) {
        removeSocketFromRoom(ws.ctx.carId, ws);
      }
    });
  });

  server.on("upgrade", (request, socket, head) => {
    if (!request.url.startsWith("/ws")) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  return {
    broadcastPublic,
    sendPrivateToUser,
    refreshPrivateStates,
    broadcastBid
  };
}

module.exports = {
  createWsManager
};
