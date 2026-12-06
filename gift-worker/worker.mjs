const maxBytes = 30 * 1024;
const lifetime = 30 * 86400;
const idPath = /^\/gifts\/([A-Za-z0-9_-]{24})$/;
const cardOrigin = "https://devin2255.github.io";

async function requestBody(request) {
  const declared = Number(request.headers.get("Content-Length"));
  if (!request.body || declared > maxBytes) return null;
  const bytes = new Uint8Array(maxBytes);
  const reader = request.body.getReader();
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return length > 28 ? bytes.slice(0, length) : null;
      if (length + value.length > maxBytes) return null;
      bytes.set(value, length);
      length += value.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
}

export default {
  async fetch(request, env) {
    // Native clients send no Origin. Browser reads are limited to the public card.
    const origin = request.headers.get("Origin");
    const cors = origin === cardOrigin ? { "Access-Control-Allow-Origin": cardOrigin } : {};
    const headers = { ...cors, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    const reply = (status, body = null) => new Response(body, {
      status, headers: { ...headers, "Content-Type": "application/octet-stream" }
    });
    const id = idPath.exec(new URL(request.url).pathname)?.[1];
    if (!id) return reply(404);
    const method = request.method;
    if (method === "GET" && (!origin || origin === cardOrigin)) {
      try {
        const value = await env.GIFTS.get(id, "arrayBuffer");
        return value ? reply(200, value) : reply(404);
      } catch { return reply(503); }
    }
    if (method !== "PUT" || origin) return reply(405);
    if (request.headers.get("Content-Type") !== "application/octet-stream") return reply(415);
    const ip = request.headers.get("CF-Connecting-IP");
    if (!ip) return reply(403);
    try {
      // The per-IP limiter is local to each Cloudflare location. The account's
      // Workers Free / KV ceilings apply across all locations.
      if (!(await env.GIFT_UPLOADS.limit({ key: ip })).success) return reply(429);
      const bytes = await requestBody(request);
      if (!bytes) return reply(413);
      // Uploaders pick fresh random locators. Do not extend an existing gift.
      if (await env.GIFTS.get(id, "arrayBuffer")) return reply(409);
      await env.GIFTS.put(id, bytes.buffer, { expirationTtl: lifetime });
      return reply(201);
    } catch {
      // KV hard quotas and provider outages both leave offline sharing available.
      return reply(503);
    }
  }
};
