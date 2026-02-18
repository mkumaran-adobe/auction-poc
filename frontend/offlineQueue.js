const KEY = "auction-poc-offline-queue-v1";

function readQueue() {
  const raw = localStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : [];
}

function writeQueue(items) {
  localStorage.setItem(KEY, JSON.stringify(items));
}

export function enqueueBid(carId) {
  const queue = readQueue();
  queue.push({ type: "BID", carId, queuedAt: Date.now() });
  writeQueue(queue);
}

export async function flushQueue(sendBid) {
  const queue = readQueue();
  if (!queue.length) {
    return;
  }
  const nextQueue = [];
  for (const item of queue) {
    if (item.type !== "BID") {
      continue;
    }
    try {
      await sendBid(item.carId);
    } catch (err) {
      nextQueue.push(item);
    }
  }
  writeQueue(nextQueue);
}
