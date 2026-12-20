import test from "node:test";
import assert from "node:assert/strict";
import { parseM3u, rewritePlaylist } from "./worker.js";

test("parseM3u derives stable channel IDs", () => {
  const channels = parseM3u(`
#EXTM3U
#EXTINF:-1 tvg-id="ExampleHD" tvg-name="Example HD" group-title="Test",Example HD
https://example.com/live/example/index.m3u8
#EXTINF:-1 tvg-name="Example HD" group-title="Test",Example HD
https://example.com/live/example-2/index.m3u8
`);

  assert.deepEqual(
    channels.map(({ id, name, url }) => ({ id, name, url })),
    [
      { id: "examplehd", name: "Example HD", url: "https://example.com/live/example/index.m3u8" },
      { id: "example-hd", name: "Example HD", url: "https://example.com/live/example-2/index.m3u8" }
    ]
  );
});

test("rewritePlaylist replaces channel URLs with Worker routes", () => {
  const body = `#EXTM3U
#EXTINF:-1 tvg-id="ExampleHD",Example HD
https://example.com/live/example/index.m3u8
`;

  assert.equal(
    rewritePlaylist(body, "2", "https://channels.example.workers.dev"),
    `#EXTM3U
#EXTINF:-1 tvg-id="ExampleHD",Example HD
https://channels.example.workers.dev/live/2/examplehd.m3u8
`
  );
});


test("parseM3u supports dotted tvg-id values and stable channel routes", () => {
  const source = `#EXTM3U
#EXTINF:-1 tvg-id="BBC.One.HD" tvg-name="BBC One HD",BBC One HD
https://example.com/bbc/index.m3u8
`;
  const channels = parseM3u(source);
  assert.equal(channels[0].id, "bbc.one.hd");
  const rewritten = rewritePlaylist(source, "1", "https://channels.example.workers.dev");
  assert.match(rewritten, /\/live\/1\/bbc\.one\.hd\.m3u8/);
});
