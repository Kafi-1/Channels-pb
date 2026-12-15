/**
 * KaFi Public Channels Worker
 * Optional KV binding: PLAYLISTS
 *
 * KV keys:
 *   playlist:cartoon       -> raw M3U text
 *   playlist:1             -> raw M3U text
 *   channel:1:<channel-id> -> JSON: {"url":"https://.../index.m3u8"}
 *
 * If a playlist is not present in KV, it is loaded from this repository:
 *   live/playlist-{id}.m3u or live/cartoon.m3u
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const playlistMatch = url.pathname.match(/^\/live\/(?:playlist-([1-9]\d{0,2})|(cartoon))\.m3u$/i);
    if (playlistMatch) {
      const playlistId = playlistMatch[1];
      const isCartoon = Boolean(playlistMatch[2]);
      const key = isCartoon ? "playlist:cartoon" : `playlist:${playlistId}`;

      // The repository file is authoritative, so every playlist commit is reflected here.
      const path = isCartoon ? "cartoon" : `playlist-${playlistId}`;
      const source = `https://raw.githubusercontent.com/Kafi-1/Channels-pb/main/live/${path}.m3u`;
      const upstream = await fetch(source, {
        headers: { "user-agent": "KaFi-Channel-Worker/1.0" },
        cf: { cacheTtl: 60, cacheEverything: true }
      });
      let body = upstream.ok ? await upstream.text() : null;

      // Use KV only as a fallback if the repository file cannot be fetched.
      if (body == null && env.PLAYLISTS) {
        body = await env.PLAYLISTS.get(key);
      }
      if (body == null) {
        return new Response("Playlist not found", { status: upstream.status === 404 ? 404 : 502 });
      }

      return new Response(request.method === "HEAD" ? null : body, {
        headers: {
          "content-type": "audio/x-mpegurl; charset=utf-8",
          "cache-control": "public, max-age=60",
          "access-control-allow-origin": "*"
        }
      });
    }

    const channelMatch = url.pathname.match(/^\/live\/([1-9]\d{0,2})\/([a-zA-Z0-9_-]+)\.m3u8$/);
    if (channelMatch) {
      if (!env.PLAYLISTS) {
        return new Response("PLAYLISTS KV binding is not configured", { status: 503 });
      }
      const [, playlistId, channelId] = channelMatch;
      const raw = await env.PLAYLISTS.get(`channel:${playlistId}:${channelId}`);
      if (!raw) return new Response("Channel not configured", { status: 404 });
      let item;
      try { item = JSON.parse(raw); } catch { return new Response("Invalid channel record", { status: 500 }); }
      if (!item.url || !/^https:\/\//i.test(item.url)) return new Response("Invalid upstream URL", { status: 500 });
      return fetch(item.url, { headers: { "user-agent": "KaFi-Channel-Worker/1.0" } });
    }

    return new Response("KaFi Public Channels Worker", {
      headers: { "content-type": "text/plain; charset=utf-8" }
    });
  }
};
