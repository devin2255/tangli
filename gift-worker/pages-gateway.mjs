// A free Pages hostname for networks that cannot reach workers.dev.
// The service binding keeps validation, rate limits and KV in the same Worker.
export default {
  fetch(request, env) {
    if (!/^\/gifts\/[A-Za-z0-9_-]{24}$/.test(new URL(request.url).pathname)) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    return env.GIFT_SERVICE.fetch(request);
  }
};
