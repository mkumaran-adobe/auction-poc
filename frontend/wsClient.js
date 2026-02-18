import { WS_BASE } from "./config.js";

export function createAuctionSocket({ carId, userId, onMessage, onStatus }) {
  let ws = null;
  let closedByClient = false;
  let reconnectTimer = null;

  function connect() {
    ws = new WebSocket(`${WS_BASE}/ws`);

    ws.addEventListener("open", () => {
      onStatus?.({ connected: true });
      ws.send(
        JSON.stringify({
          op: "subscribe",
          carId,
          userId
        })
      );
    });

    ws.addEventListener("message", (event) => {
      try {
        const message = JSON.parse(event.data);
        onMessage?.(message);
      } catch (err) {
        console.error("WS parse error", err);
      }
    });

    ws.addEventListener("close", () => {
      onStatus?.({ connected: false });
      if (!closedByClient) {
        reconnectTimer = setTimeout(connect, 1500);
      }
    });

    ws.addEventListener("error", () => {
      onStatus?.({ connected: false });
    });
  }

  connect();

  return {
    close() {
      closedByClient = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      ws?.close();
    }
  };
}
