import { h, render } from "https://esm.sh/preact@10.26.4";
import { useEffect, useMemo, useState } from "https://esm.sh/preact@10.26.4/hooks";
import { API_BASE } from "./config.js";
import { getSession } from "./session.js";
import { createAuctionSocket } from "./wsClient.js";
import { enqueueBid, flushQueue } from "./offlineQueue.js";

function formatINR(value) {
  return `₹ ${Number(value || 0).toLocaleString("en-IN")}`;
}

function getCarIdFromUrl() {
  const params = new URLSearchParams(globalThis.location.search);
  return params.get("carId");
}

function CarPage() {
  const session = getSession();
  const carId = getCarIdFromUrl();
  const [car, setCar] = useState(null);
  const [expiresAt, setExpiresAt] = useState(null);
  const [userBase, setUserBase] = useState(null);
  const [colorState, setColorState] = useState({ tone: "red", label: "Loading your base..." });
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [closed, setClosed] = useState(false);
  const [winnerText, setWinnerText] = useState("");
  const [flash, setFlash] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!carId) {
      setError("Missing carId in URL.");
      return;
    }

    fetch(`${API_BASE}/cars/${encodeURIComponent(carId)}`)
      .then((res) => res.json())
      .then((payload) => {
        if (!payload.car) {
          throw new Error("Car not found");
        }
        setCar(payload.car);
        setExpiresAt(payload.car.expiresAt ?? null);
        setClosed(payload.car.open === false);
        if (payload.car.open === false) {
          if (payload.car.winnerUserId) {
            setWinnerText(
              payload.car.winnerUserId === session.userId
                ? "Auction closed. You won this auction."
                : `Auction closed. Winner: ${payload.car.winnerUserId}`
            );
          } else {
            setWinnerText("Auction closed. No bids were placed.");
          }
        }
      })
      .catch(() => setError("Could not load car details."));
  }, [carId]);

  useEffect(() => {
    if (!carId) {
      return undefined;
    }

    const client = createAuctionSocket({
      carId,
      userId: session.userId,
      onStatus: ({ connected: isConnected }) => {
        setConnected(isConnected);
        if (isConnected) {
          flushQueue(async () => submitBid(true));
        }
      },
      onMessage: (message) => {
        if (message.type === "snapshot") {
          setExpiresAt(message.expiresAt ? Number(message.expiresAt) : null);
          setClosed(message.open === false);
          if (message.open === false) {
            if (message.winnerUserId) {
              setWinnerText(
                message.winnerUserId === session.userId
                  ? "Auction closed. You won this auction."
                  : `Auction closed. Winner: ${message.winnerUserId}`
              );
            } else {
              setWinnerText("Auction closed. No bids were placed.");
            }
          }
        }
        if (message.type === "private") {
          setUserBase(Number(message.userBase || 0));
          if (message.tone && message.label) {
            setColorState({ tone: message.tone, label: message.label });
          }
        }
        if (message.type === "bid" && message.carId === carId) {
          setExpiresAt(message.expiresAt ? Number(message.expiresAt) : null);
        }
        if (message.type === "auction:closed" && message.carId === carId) {
          setClosed(true);
          setExpiresAt(null);
          if (message.winnerUserId) {
            setWinnerText(
              message.winnerUserId === session.userId
                ? "Auction closed. You won this auction."
                : `Auction closed. Winner: ${message.winnerUserId}`
            );
          } else {
            setWinnerText("Auction closed. No bids were placed.");
          }
        }
        if (message.type === "auction:reset" && message.carId === carId) {
          setClosed(false);
          setExpiresAt(null);
          setWinnerText("");
          setError("");
        }
      }
    });

    return () => client.close();
  }, [carId, session.userId]);

  useEffect(() => {
    if (!car || userBase !== null) {
      return;
    }
    setUserBase(Number(car.starting_price));
  }, [car, userBase]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!expiresAt) {
        setSecondsLeft(0);
        return;
      }
      const diff = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setSecondsLeft(diff);
      if (diff === 0 && !closed) {
        setClosed(true);
      }
    }, 300);
    return () => clearInterval(timer);
  }, [expiresAt, closed]);

  const suggestedAmount = useMemo(() => {
    if (userBase === null) {
      return null;
    }
    return userBase + 2000;
  }, [userBase]);

  async function submitBid(isReplay = false) {
    if (closed || busy) {
      return;
    }
    if (!navigator.onLine) {
      enqueueBid(carId);
      setError("Offline. Bid queued and will sync on reconnect.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/cars/${encodeURIComponent(carId)}/bids`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: session.userId
        })
      });
      const payload = await res.json();
      if (!res.ok) {
        if (payload.error === "AUCTION_CLOSED") {
          setClosed(true);
          setError("Auction is closed.");
        } else if (payload.error === "INVALID_INCREMENT") {
          setError("Bid rejected: must be exactly your current base + ₹2,000.");
        } else {
          setError(payload.message || "Bid rejected.");
        }
        return;
      }

      if (payload.newBase !== undefined) {
        setUserBase(Number(payload.newBase));
      }
      if (payload.tone && payload.label) {
        setColorState({ tone: payload.tone, label: payload.label });
      }
      setFlash(true);
      setTimeout(() => setFlash(false), 450);
    } catch (err) {
      console.error("Bid request failed", err);
      if (!isReplay) {
        enqueueBid(carId);
      }
      setError("Could not place bid now. Saved for retry.");
    } finally {
      setBusy(false);
    }
  }

  async function resetAuction() {
    if (resetting) {
      return;
    }
    setResetting(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/cars/${encodeURIComponent(carId)}/reset`, {
        method: "POST"
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload.error || "Reset failed.");
      }
    } catch (err) {
      console.error("Reset request failed", err);
      setError("Could not reset auction.");
    } finally {
      setResetting(false);
    }
  }

  const suggestedLabel = suggestedAmount === null ? "" : formatINR(suggestedAmount);
  const buttonLabel = busy ? "Placing..." : `Place Bid ${suggestedLabel}`;
  const shownBase = userBase === null ? "—" : formatINR(userBase);

  return car
    ? h("div", { class: "auction-page" }, [
    h("a", { href: "./index.html", class: "back-link" }, "← Back"),
    h("section", { class: "hero-card" }, [
      h("img", { src: car.image_url, alt: car.title, class: "hero-image" }),
      h("div", { class: "hero-overlay" }),
      h("div", { class: "hero-content" }, [
        h("h1", null, car.title),
        h("p", null, `${car.kms_driven} km • ${car.fuel} • ${car.transmission} • ${car.owners}`),
        h("p", null, car.location)
      ])
    ]),
    h("section", { class: "auction-panel" }, [
      h("div", { class: `big-amount ${colorState.tone} ${flash ? "flash" : ""}` }, [
        h("p", { class: "big-label" }, "Your Personal Base"),
        h("p", { class: "big-value" }, shownBase),
        h("p", { class: "state-label" }, colorState.label)
      ]),
      h("div", { class: "public-strip" }, [
        h("span", null, "Live auction"),
        h(
          "span",
          {
            class: `countdown ${secondsLeft <= 10 ? "pulse" : ""}`
          },
          closed ? "Closed" : `Time left: ${secondsLeft}s`
        )
      ]),
      winnerText ? h("p", { class: "winner-text" }, winnerText) : null,
      h("button", {
        class: `bid-button ${colorState.tone}`,
        onClick: () => submitBid(false),
        disabled: closed || busy || userBase === null
      }, buttonLabel),
      h("button", {
        class: "bid-button reset-button",
        onClick: resetAuction,
        disabled: resetting
      }, resetting ? "Resetting..." : "Reset Auction"),
      h("p", { class: "user-line" }, `User: ${session.displayName} (${session.userId})`),
      h("p", { class: "user-line" }, connected ? "WebSocket connected" : "WebSocket reconnecting..."),
      error ? h("p", { class: "error-text" }, error) : null
    ])
  ])
    : h("div", { class: "loading-wrap" }, "Loading auction...");
}

render(h(CarPage), document.getElementById("app"));
