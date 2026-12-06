(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./gift-link"));
  else root.GiftCloud = factory(root.GiftLink);
})(globalThis, function (links) {
  "use strict";

  // Set after deploying the Workers Free service. The preview can use loopback.
  const endpoint = "";
  const localEndpoint = "http://127.0.0.1:41874/api";
  const publicPrefix = links.origin + "/card/#s=";
  const localPrefix = "http://127.0.0.1:41874/card/#s=";
  const limit = 30 * 1024;
  const lifetime = 30 * 24 * 60 * 60;
  const uploadError = "短链接服务暂时不可用，可以复制离线链接或保存送鱼文件";
  const fetchError = "暂时读取不到鱼卡，请检查网络后重试";
  const invalid = () => new Error("鱼卡链接不完整或内容已损坏，请重新复制");

  function tokenFor(bytes) {
    return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }

  async function keys(token) {
    if (!/^[A-Za-z0-9_-]{22}$/.test(token)) throw invalid();
    const seed = Uint8Array.from(atob(token.replaceAll("-", "+").replaceAll("_", "/")), char => char.charCodeAt(0));
    if (tokenFor(seed) !== token) throw invalid();
    const master = await crypto.subtle.importKey("raw", seed, "HKDF", false, ["deriveBits"]);
    const encoder = new TextEncoder();
    const salt = encoder.encode("Tangli gift #s v1");
    const derive = (purpose, bits) =>
      crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: encoder.encode(purpose) }, master, bits);
    const [address, secret] = await Promise.all([derive("storage locator", 144), derive("AES-GCM encryption", 256)]);
    const key = await crypto.subtle.importKey("raw", secret, "AES-GCM", false, ["encrypt", "decrypt"]);
    return { id: tokenFor(new Uint8Array(address)), key };
  }

  async function readBounded(response) {
    if (!response.body || Number(response.headers.get("Content-Length")) > limit) throw invalid();
    const result = new Uint8Array(limit);
    const reader = response.body.getReader();
    let length = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return result.subarray(0, length);
        if (length + value.length > limit) throw invalid();
        result.set(value, length);
        length += value.length;
      }
    } finally { await reader.cancel().catch(() => {}); }
  }

  function request(service, id, options) {
    return fetch(service + "/gifts/" + id, {
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      cache: "no-store", signal: AbortSignal.timeout(8000), ...options
    });
  }

  async function publish(payload, service = endpoint) {
    if (!service) throw new Error(uploadError);
    if (payload.length + 28 > limit) throw new Error("画稿超过短链接容量，原画可以用离线链接或送鱼文件分享");
    const token = tokenFor(crypto.getRandomValues(new Uint8Array(16)));
    const { id, key } = await keys(token);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, payload);
    const body = new Uint8Array(12 + ciphertext.byteLength);
    body.set(iv);
    body.set(new Uint8Array(ciphertext), 12);
    const response = await request(service, id, {
      method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body
    }).catch(() => { throw new Error(uploadError); });
    if (response.status === 429) throw new Error("短链接生成已达限额，请稍后重试，或复制离线链接");
    if (response.status !== 201) throw new Error(uploadError);
    return (service === localEndpoint ? localPrefix : publicPrefix) + token;
  }

  async function retrieve(token, service = endpoint) {
    if (!service) throw new Error(fetchError);
    const { id, key } = await keys(token);
    const response = await request(service, id).catch(() => { throw new Error(fetchError); });
    if (response.status === 404) throw new Error("鱼卡已过期或尚未同步。刚收到的链接可以稍后再试");
    if (!response.ok) throw new Error(fetchError);
    const bytes = await readBounded(response).catch(() => { throw new Error(fetchError); });
    if (bytes.length <= 28) throw invalid();
    try {
      const payload = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
      return new Uint8Array(payload);
    } catch { throw invalid(); }
  }

  return { endpoint, localEndpoint, publicPrefix, localPrefix, limit, lifetime, publish, retrieve };
});
