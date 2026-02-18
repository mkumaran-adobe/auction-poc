const KEY = "auction-poc-session-v1";

function randomId() {
  return `user_${Math.random().toString(36).slice(2, 10)}`;
}

export function getSession() {
  const existing = localStorage.getItem(KEY);
  if (existing) {
    return JSON.parse(existing);
  }

  const id = randomId();
  const session = {
    userId: id,
    displayName: `Bidder ${id.slice(-4).toUpperCase()}`
  };
  localStorage.setItem(KEY, JSON.stringify(session));
  return session;
}
