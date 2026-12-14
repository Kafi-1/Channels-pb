# KaFi Public Channels

Public playlist Worker scaffold for KaFi.

## Routes
- `/live/cartoon.m3u`
- `/live/playlist-1.m3u` through `/live/playlist-999.m3u`
- `/live/{playlist-id}/{channel-id}.m3u8`

## Cloudflare setup
1. Create a Workers KV namespace.
2. Set the namespace binding name to `PLAYLISTS`.
3. Replace the placeholder KV namespace ID in `wrangler.toml`.
4. Add playlist text using keys such as `playlist:1` and `playlist:cartoon`.
5. Add channel records using keys such as `channel:1:channel-id` with JSON value `{"url":"https://example.com/index.m3u8"}`.

This repository currently contains placeholders only. No real channel URLs or secrets are included.

## Important
This initial Worker returns the upstream HLS response directly. Nested playlist rewriting, segment proxying, and production hardening are not implemented yet.
