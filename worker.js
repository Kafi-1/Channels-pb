/**
 * KaFi Public Channels Worker
 *
 * Repository files in live/*.m3u are the source of truth. The Worker:
 * - serves each playlist from GitHub
 * - rewrites channel URLs to stable Worker routes
 * - resolves channel records directly from the M3U file
 * - proxies HLS manifests and media segments
 *
 * Optional KV fallback keys:
 *   playlist:<id>
 *   channel:<playlist-id>:<channel-id>
 */

const USER_AGENT = "KaFi-Channel-Worker/1.0";

export function safeId(value, fallback = "channel") {
  const cleaned = String(value ?? "")
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-")
    .toLowerCase();
  return cleaned || fallback;
}

export function parseM3u(body) {
  if (!body) return [];
  const lines = body.replace(/^\uFEFF/, "").split(/\r?\n/);
  const channels = [];
  let metadata = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("#EXTINF")) {
      metadata = trimmed;
      continue;
    }
    if (trimmed.startsWith("#")) continue;
    if (!/^https?:\/\//i.test(trimmed)) continue;

    const tvgId = metadata?.match(/\btvg-id="([^"]*)"/i)?.[1];
    const tvgName = metadata?.match(/\btvg-name="([^"]*)"/i)?.[1];
    const name = tvgName || metadata?.split(",").slice(1).join(",").trim() || "Channel";
    const group = metadata?.match(/\bgroup-title="([^"]*)"/i)?.[1] || "";
    const baseId = safeId(tvgId || name, `channel-${channels.length + 1}`);
    let id = baseId;
    let suffix = 2;
    while (channels.some((channel) => channel.id === id)) id = `${baseId}-${suffix++}`;

    channels.push({ id, name, group, url: trimmed, metadata });
    metadata = null;
  }

  return channels;
}

function getPlaylistInfo(pathname) {
  const match = pathname.match(/^\/live\/(?:playlist-([1-9]\d{0,2})|(cartoon))\.m3u$/i);
  if (!match) return null;
  return match[1]
    ? { id: match[1], key: `playlist:${match[1]}`, file: `playlist-${match[1]}` }
    : { id: "cartoon", key: "playlist:cartoon", file: "cartoon" };
}

async function loadPlaylist(playlist, env) {
  const owner = env.GITHUB_OWNER || "Kafi-1";
  const repo = env.GITHUB_REPO || "Channels-pb";
  const branch = env.GITHUB_BRANCH || "main";
  const source = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/live/${encodeURIComponent(playlist.file)}.m3u`;
  const upstream = await fetch(source, {
    headers: { "user-agent": USER_AGENT },
    cf: { cacheTtl: 60, cacheEverything: true }
  });
  if (upstream.ok) return { body: await upstream.text(), status: upstream.status };

  if (env.PLAYLISTS) {
    const fallback = await env.PLAYLISTS.get(playlist.key);
    if (fallback) return { body: fallback, status: 200 };
  }

  return { body: null, status: upstream.status === 404 ? 404 : 502 };
}

export function rewritePlaylist(body, playlistId, origin) {
  const channels = parseM3u(body);
  if (!channels.length) return body;

  const lines = body.replace(/^\uFEFF/, "").split(/\r?\n/);
  let channelIndex = 0;
  return lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("#") || !/^https?:\/\//i.test(trimmed)) return line;
    const channel = channels[channelIndex++];
    return channel ? `${origin}/live/${playlistId}/${channel.id}.m3u8` : line;
  }).join("\n");
}

async function findChannel(playlistId, channelId, env) {
  if (env.PLAYLISTS) {
    const raw = await env.PLAYLISTS.get(`channel:${playlistId}:${channelId}`);
    if (raw) {
      try {
        const item = JSON.parse(raw);
        if (item.url && /^https:\/\//i.test(item.url)) return item.url;
      } catch {}
    }
  }

  const playlist = playlistId === "cartoon"
    ? { id: "cartoon", key: "playlist:cartoon", file: "cartoon" }
    : { id: playlistId, key: `playlist:${playlistId}`, file: `playlist-${playlistId}` };
  const loaded = await loadPlaylist(playlist, env);
  if (!loaded.body) return null;
  return parseM3u(loaded.body).find((channel) => channel.id === channelId)?.url || null;
}

function resolveUrl(value, baseUrl) {
  try {
    const resolved = new URL(value, baseUrl);
    return resolved.protocol === "https:" || resolved.protocol === "http:" ? resolved : null;
  } catch {
    return null;
  }
}

function rewriteHls(body, upstreamUrl, proxyUrl) {
  return body.replace(/\r\n/g, "\n").split("\n").map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;

    let rewritten = line;
    rewritten = rewritten.replace(/URI="([^"]+)"/gi, (match, uri) => {
      const resolved = resolveUrl(uri, upstreamUrl);
      if (!resolved) return match;
      const target = proxyUrl(resolved.href);
      return `URI="${target}"`;
    });

    if (!trimmed.startsWith("#")) {
      const resolved = resolveUrl(trimmed, upstreamUrl);
      if (resolved) rewritten = proxyUrl(resolved.href);
    }
    return rewritten;
  }).join("\n");
}

function copyHeaders(upstream, extra = {}) {
  const headers = new Headers(extra);
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified", "cache-control"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("access-control-allow-origin", "*");
  headers.set("access-control-allow-methods", "GET, HEAD, OPTIONS");
  headers.set("access-control-expose-headers", "Content-Length, Content-Range");
  return headers;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, HEAD, OPTIONS",
          "access-control-allow-headers": "*"
        }
      });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const playlist = getPlaylistInfo(url.pathname);
    if (playlist) {
      const loaded = await loadPlaylist(playlist, env);
      if (!loaded.body) {
        return new Response("Playlist not found", { status: loaded.status });
      }
      const body = rewritePlaylist(loaded.body, playlist.id, url.origin);
      return new Response(request.method === "HEAD" ? null : body, {
        headers: {
          "content-type": "application/vnd.apple.mpegurl; charset=utf-8",
          "cache-control": "public, max-age=60",
          "access-control-allow-origin": "*"
        }
      });
    }

    const channelMatch = url.pathname.match(/^\/live\/([1-9]\d{0,2}|cartoon)\/([a-zA-Z0-9._-]+)\.m3u8$/i);
    if (channelMatch) {
      const [, playlistId, channelId] = channelMatch;
      const channelUrl = await findChannel(playlistId.toLowerCase(), channelId.toLowerCase(), env);
      if (!channelUrl) return new Response("Channel not found", { status: 404 });

      let upstreamUrl = channelUrl;
      const requestedUrl = url.searchParams.get("url");
      if (requestedUrl) {
        let target;
        try { target = new URL(requestedUrl); } catch {
          return new Response("Invalid proxy URL", { status: 400 });
        }
        const channelOrigin = new URL(channelUrl).origin;
        if (target.protocol !== "https:" && target.protocol !== "http:") {
          return new Response("Invalid proxy URL", { status: 400 });
        }
        if (target.origin !== channelOrigin) {
          return new Response("Cross-origin proxy request blocked", { status: 403 });
        }
        upstreamUrl = target.href;
      }

      const headers = new Headers({ "user-agent": USER_AGENT });
      for (const name of ["range", "if-range", "if-none-match", "if-modified-since"]) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      const upstream = await fetch(upstreamUrl, {
        headers,
        cf: { cacheTtl: 30, cacheEverything: true }
      });

      if (!upstream.ok && upstream.status !== 206) {
        return new Response("Upstream unavailable", {
          status: upstream.status === 404 ? 404 : 502,
          headers: { "access-control-allow-origin": "*" }
        });
      }

      const contentType = upstream.headers.get("content-type") || "";
      const isManifest = contentType.includes("mpegurl") || /\.m3u8(?:$|\?)/i.test(upstreamUrl);
      if (!isManifest) {
        return new Response(request.method === "HEAD" ? null : upstream.body, {
          status: upstream.status,
          headers: copyHeaders(upstream)
        });
      }

      const body = await upstream.text();
      const proxyUrl = (target) =>
        `${url.origin}/live/${playlistId}/${channelId}.m3u8?url=${encodeURIComponent(target)}`;
      const rewritten = rewriteHls(body, upstreamUrl, proxyUrl);
      return new Response(request.method === "HEAD" ? null : rewritten, {
        status: upstream.status,
        headers: copyHeaders(upstream, { "content-type": "application/vnd.apple.mpegurl; charset=utf-8" })
      });
    }

    return new Response("KaFi Public Channels Worker", {
      headers: { "content-type": "text/plain; charset=utf-8", "access-control-allow-origin": "*" }
    });
  }
};
