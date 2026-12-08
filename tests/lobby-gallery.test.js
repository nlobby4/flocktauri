// The welcome screen's "From the gallery" grid shows the user's own posts (private and public builds).
// Run: node tests/lobby-gallery.test.js  (exits 1 on failure)
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../extension/injected.js"), "utf8");
const start = source.indexOf("const LOBBY_GALLERY = [");
const end = source.indexOf("function setupLoginExtras()");
assert.ok(start > 0 && end > start, "swapLobbyGallery not found");
const ctx = {};
vm.runInNewContext(source.slice(start, end) + "\nthis.LOBBY_GALLERY = LOBBY_GALLERY; this.swapLobbyGallery = swapLobbyGallery;", ctx);

const ids = ["1281551", "1181879", "1177121", "1168600", "1156278", "1152143"];
assert.deepEqual([...ctx.LOBBY_GALLERY.map(g => g.url)], ids.map(id => "https://flockmod.com/gallery/post/view/" + id), "the six posts in order, no ?search");
for (const g of ctx.LOBBY_GALLERY) assert.match(g.thumb, /^https:\/\/img\.flockmod\.com\/thumbs\/[0-9a-f]{2}\/[0-9a-f]{32}$/);

const seen = [];
const backdrop = { data: { news: [1], gallery: [{ url: "x" }], ideas: [2] }, render() { seen.push(this.data); } };
ctx.swapLobbyGallery(backdrop);
assert.equal(seen.length, 1, "already loaded data is redrawn at once");
assert.equal(seen[0].gallery.length, 6);
assert.equal(JSON.stringify([seen[0].news, seen[0].ideas]), "[[1],[2]]", "news and ideas untouched");
const wrapped = backdrop.render;
ctx.swapLobbyGallery(backdrop);
assert.equal(backdrop.render, wrapped, "wrapped only once");
backdrop.data = { gallery: [{ url: "new" }] };
backdrop.render();
assert.equal(seen[1].gallery[0].url, ctx.LOBBY_GALLERY[0].url, "a fresh load is swapped too");
ctx.swapLobbyGallery(null);
// The public build keeps the gallery and its call on the welcome screen.
const markers = path.join(__dirname, "../scripts/private-markers.js");  // absent on the public branch, whose source is already public
const pub = fs.existsSync(markers) ? require(markers).transform(source, "public") : source;
assert.ok(pub.includes("const LOBBY_GALLERY = [") && pub.includes("swapLobbyGallery(window.UI?.loginDialog?.backdrop);"), "the public build has the gallery");
console.log("PASS lobby-gallery");
