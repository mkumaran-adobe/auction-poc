-- Atomic bid placement for per-user base increment model.
-- Privacy note: only publicHigh is written to event stream.

local auctionId = ARGV[1]
local userId = ARGV[2]
local amount = tonumber(ARGV[3])
local serverTs = tonumber(ARGV[4])
local expirySeconds = tonumber(ARGV[5])
local startingPrice = tonumber(ARGV[6])
local increment = tonumber(ARGV[7])

local metaKey = "auction:" .. auctionId .. ":meta"
local userBaseKey = "auction:" .. auctionId .. ":user:" .. userId .. ":base"
local biddersKey = "auction:" .. auctionId .. ":bidders"
local publicHighKey = "auction:" .. auctionId .. ":publicHigh"
local leaderKey = "auction:" .. auctionId .. ":leaderUser"
local eventsKey = "auction:" .. auctionId .. ":events"
local expiryKey = "auctions:expiry"

local openValue = redis.call("HGET", metaKey, "open")
if openValue == "0" then
  return {0, "AUCTION_CLOSED"}
end

if not openValue then
  redis.call("HSET", metaKey, "open", "1")
end

local currentBase = redis.call("GET", userBaseKey)
if not currentBase then
  currentBase = startingPrice
else
  currentBase = tonumber(currentBase)
end

local expected = currentBase + increment
if amount ~= expected then
  return {0, "INVALID_INCREMENT", tostring(expected), tostring(currentBase)}
end

local expiresAt = serverTs + (expirySeconds * 1000)
redis.call("SET", userBaseKey, tostring(amount))
redis.call("ZADD", biddersKey, amount, userId)

local publicHighRaw = redis.call("GET", publicHighKey)
local publicHigh = startingPrice
if publicHighRaw then
  publicHigh = tonumber(publicHighRaw)
else
  redis.call("SET", publicHighKey, tostring(publicHigh))
end

if amount > publicHigh then
  publicHigh = amount
  redis.call("SET", publicHighKey, tostring(publicHigh))
  redis.call("SET", leaderKey, userId)
elseif amount == publicHigh then
  local existingLeader = redis.call("GET", leaderKey)
  if not existingLeader then
    redis.call("SET", leaderKey, userId)
  end
end

redis.call("SET", publicHighKey, tostring(publicHigh))
redis.call("HSET", metaKey, "open", "1", "expiresAt", tostring(expiresAt))
local eventId = redis.call(
  "XADD",
  eventsKey,
  "*",
  "type",
  "bid",
  "carId",
  auctionId,
  "userId",
  userId,
  "userBase",
  tostring(amount),
  "amountPublic",
  tostring(publicHigh),
  "serverTs",
  tostring(serverTs),
  "expiresAt",
  tostring(expiresAt)
)
redis.call("ZADD", expiryKey, expiresAt, auctionId)

return {1, eventId, tostring(amount), tostring(publicHigh), tostring(expiresAt)}
