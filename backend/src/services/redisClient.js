const { createClient } = require("redis");

async function createRedis(redisUrl) {
  const client = createClient({ url: redisUrl });
  client.on("error", (err) => {
    console.error("[redis] error", err.message);
  });
  await client.connect();
  return client;
}

async function evalSha(redis, sha, keys, args) {
  try {
    return await redis.evalSha(sha, {
      keys,
      arguments: args
    });
  } catch (err) {
    if (err && String(err.message).includes("NOSCRIPT")) {
      return null;
    }
    throw err;
  }
}

module.exports = {
  createRedis,
  evalSha
};
