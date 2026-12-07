// A free Pages hostname for networks that cannot reach workers.dev.
// The service binding keeps validation, rate limits and KV in the same Worker.
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    // Only stream versioned Windows assets from the project's own release.
    const asset = /^\/download\/(Tangli-(v\d{1,3}\.\d{1,3}\.\d{1,3})-(?:Setup|Windows-x64)\.exe)$/.exec(path);
    if (asset) {
      if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
      const headers = new Headers();
      const range = request.headers.get("Range");
      if (range) {
        if (!/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return new Response(null, { status: 416 });
        headers.set("Range", range);
      }
      const upstream = await fetch(`https://github.com/devin2255/tangli/releases/download/${asset[2]}/${asset[1]}`, {
        method: request.method, headers, redirect: "follow"
      });
      if (upstream.status !== 200 && upstream.status !== 206) {
        return new Response(null, { status: upstream.status === 404 || upstream.status === 416 ? upstream.status : 502 });
      }
      if (!upstream.headers.get("Content-Type")?.toLowerCase().startsWith("application/octet-stream")) {
        return new Response(null, { status: 502 });
      }
      const result = new Headers({
        "Content-Disposition": `attachment; filename="${asset[1]}"`, "Content-Type": "application/octet-stream",
        "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=86400"
      });
      for (const name of ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"]) {
        if (upstream.headers.has(name)) result.set(name, upstream.headers.get(name));
      }
      return new Response(upstream.body, { status: upstream.status, headers: result });
    }
    if (!/^\/gifts\/[A-Za-z0-9_-]{24}$/.test(path)) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    return env.GIFT_SERVICE.fetch(request);
  }
};
