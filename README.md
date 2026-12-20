# KaFi Public Channels

GitHub-hosted M3U playlists served by a Cloudflare Worker.

## Add a playlist

Create a file in `live/`, for example `live/playlist-2.m3u`, using standard M3U/HLS syntax:

```m3u
#EXTM3U
#EXTINF:-1 tvg-id="ExampleHD" tvg-name="Example HD" group-title="Entertainment",Example HD
https://example.com/live/example/index.m3u8
```

Then deploy the Worker. The playlist is available at:

- `/live/playlist-2.m3u`
- `/live/{playlist-id}/{channel-id}.m3u8`

The existing routes include `/live/cartoon.m3u` and `/live/playlist-1.m3u` through `/live/playlist-999.m3u`.

Channel IDs come from `tvg-id`, or from `tvg-name`/the channel title when `tvg-id` is absent. Examples:

- `tvg-id="ExampleHD"` -> `/live/2/examplehd.m3u8`
- `tvg-name="Example HD"` -> `/live/2/example-hd.m3u8`

The Worker rewrites playlist entries to its own channel routes, loads each upstream HLS manifest, rewrites nested M3U URLs, and proxies matching-origin segments.

## Cloudflare setup

1. Create a Workers KV namespace.
2. Bind it as `PLAYLISTS` in `wrangler.toml` or the Cloudflare dashboard.
3. Replace the placeholder KV namespace ID in `wrangler.toml`.
4. Add these GitHub repository secrets:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
5. Push to `main` or run **Deploy Worker** from the Actions tab.

When an M3U file or `worker.js` is changed and pushed to `main`, GitHub Actions automatically deploys the Worker to Cloudflare.

KV is optional fallback storage. GitHub files under `live/` are authoritative.

Optional environment variables:

- `GITHUB_OWNER` (default `Kafi-1`)
- `GITHUB_REPO` (default `Channels-pb`)
- `GITHUB_BRANCH` (default `main`)


## Automatic deployment and validation

Every push to `main` that changes `live/**`, `worker.js`, `worker.test.mjs`, `wrangler.toml`, or this workflow runs the validation tests and then deploys the Worker to Cloudflare.

Before deployment, add these repository secrets under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` — a Cloudflare API token with permission to edit Workers and deploy the Worker.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account ID that owns the Worker.

The workflow fails early with a clear message if either secret is missing. Tests run before deployment, so a failing test prevents a broken Worker from being deployed.

The Worker keeps the existing GitHub-backed playlist architecture. GitHub files under `live/` remain authoritative; Cloudflare KV remains optional fallback storage.
