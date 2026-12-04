export function deliveryEndpoint(value: string): URL {
  const url = new URL(value);
  const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password || url.hash || url.search) {
    throw new Error("Delivery connections require HTTPS (HTTP is allowed only on loopback).");
  }
  return url;
}

