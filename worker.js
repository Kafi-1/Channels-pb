/**
 * KaFi Public Channels Worker
 * Required binding: PLAYLISTS (Cloudflare KV)
 *
 * KV keys:
 *   playlist:cartoon       -> raw M3U text
 *   playlist:1             -> raw M3U text
 *   channel:1:<channel-id> -> JSON: {"url":"https://.../index.m3u8"}
 *
 * This is an initial scaffold. Add real playlist/channel data after setup.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }
    if (!env.PLAYLISTS) {
      return new Response("PLAYLISTS KV binding is not configured", { status: 503 });
    }

    const playlistMatch = url.pathname.match(/^\/live\/(?:playlist-([1-9]\d{0,2})|(cartoon))\.m3u$/i);
    if (playlistMatch) {
      const key = playlistMatch[1] ? `playlist:${playlistMatch[1]}` : "playlist:cartoon";
      const body = await env.PLAYLISTS.get(key);
      if (body == null) return new Response("Playlist not configured", { status: 404 });
      return new Response(request.method === "HEAD" ? null : body, {
        headers: { "content-type": "audio/x-mpegurl; charset=utf-8", "cache-control": "public, max-age=60", "access-control-allow-origin": "*" }
      });
    }

    const channelMatch = url.pathname.match(/^\/live\/([1-9]\d{0,2})\/([a-zA-Z0-9_-]+)\.m3u8$/);
    if (channelMatch) {
      const [, playlistId, channelId] = channelMatch;
      const raw = await env.PLAYLISTS.get(`channel:${playlistId}:${channelId}`);
      if (!raw) return new Response("Channel not configured", { status: 404 });
      let item;
      try { item = JSON.parse(raw); } catch { return new Response("Invalid channel record", { status: 500 }); }
      if (!item.url || !/^https:\/\//i.test(item.url)) return new Response("Invalid upstream URL", { status: 500 });
      return fetch(item.url, { headers: { "user-agent": "KaFi-Channel-Worker/1.0" } });
    }

    return new Response("KaFi Public Channels Worker", { headers: { "content-type": "text/plain; charset=utf-8" } });
  }
};