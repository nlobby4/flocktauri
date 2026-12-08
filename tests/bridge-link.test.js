// Plain node test for the mod server bridge link (extension/injected.js), cut out of the file and run in a
// fake window.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = file => fs.readFileSync(path.join(__dirname, "../extension", file), "utf8").replace(/\r\n/g, "\n");
const injected = read("injected.js");
const start = injected.indexOf("const bridgeLocal");
const end = injected.indexOf("\nconst startButton");
assert(start > 0 && end > start, "bridge code not found in injected.js");
const bridgeSource = injected.slice(start, end) + "\nwindow.ModSocket = ModSocket;";

class FakeWebSocket {
  static OPEN = 1;
  static last = null;
  readyState = 0;
  sent = [];
  constructor() { FakeWebSocket.last = this; }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  push(data) { this.onmessage({ data: JSON.stringify(data) }); }
}

// One fake frame: its own window, timers and socket. `top` is another frame's window or itself.
function makeFrame({ top, settings = { serverConnection: true }, store = new Map() } = {}) {
  const timers = [];
  const events = [];
  const window = { modSettings: settings, dispatchEvent: e => events.push(e.detail.type) };
  window.top = top || window;
  const mod = { modUsers: null, updateUsers() {} };
  const context = vm.createContext({
    window, mod, WebSocket: FakeWebSocket, console: { log() {}, error() {} },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)) },
    atob: s => Buffer.from(s, "base64").toString("latin1"),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].fn = null; },
    Uint16Array, Promise, Map, Set, Array, Number, String
  });
  vm.runInContext(bridgeSource, context);
  const socket = new window.ModSocket();
  FakeWebSocket.last = null;
  socket.connect();
  const ws = FakeWebSocket.last;
  ws?.open();
  return { window, socket, ws, timers, events, bridge: window.flockBridge, context };
}

(async () => {
  // No bridge: nothing connects by itself and the API stays quiet.
  const off = makeFrame({ settings: {} });
  assert.equal(off.bridge.connected, false);
  assert.equal(off.bridge.rooms.size, 0);
  assert.equal(await off.bridge.get("thumb", "x"), null);
  assert.equal(await off.bridge.get("bogus", "x"), null);

  // Connected, but the bridge bot is not: requests resolve null without sending.
  const pub = name => ({ name, private: false });
  const a = makeFrame();
  a.window.flockRoomWorkspace = { primary: { client: { room: pub("Alpha") } },
    rooms: [{ name: "slow", client: { room: pub("slow") } }, { name: "pending", client: { room: pub("pending") } }] };
  a.ws.push({ type: "bridge", connected: false, at: 1 });
  assert.equal(a.bridge.connected, false);
  assert.equal(await a.bridge.get("ages", "x"), null);
  assert.equal(a.ws.sent.length, 0);

  // Bridge and rooms messages; unknown and malformed messages are ignored.
  a.ws.push({ type: "bridge", connected: true, at: 2 });
  a.ws.push({ type: "weird", foo: 1 });
  a.ws.push({ type: "rooms", rooms: "nope" });
  a.ws.push({ type: "rooms", rooms: [{ room: "Alpha", users: 4, active15: 3 }, { room: "beta", users: 2 }, null, { users: 1 }], at: 3 });
  assert.equal(a.bridge.connected, true);
  assert.deepEqual([...a.bridge.rooms.keys()], ["alpha", "beta"]);
  assert.equal(a.bridge.rooms.get("alpha").active15, 3);
  assert.equal(a.bridge.rooms.get("beta").active15, undefined);
  assert.deepEqual(a.events, ["bridge", "bridge", "rooms"]);
  let seen = 0;
  const off1 = a.bridge.onChange(() => seen++);
  a.ws.push({ type: "rooms", rooms: [], at: 4 });
  off1();
  a.ws.push({ type: "rooms", rooms: [], at: 5 });
  assert.equal(seen, 1);

  // ages: decoded to a Uint16Array, identical requests share one GET.
  const raw = Buffer.from(new Uint16Array([0, 7, 0xffff]).buffer);
  const p1 = a.bridge.get("ages", "Alpha");
  const p2 = a.bridge.get("ages", "alpha");
  assert.equal(a.ws.sent.filter(m => m.type === "GET").length, 1);
  assert.deepEqual(a.ws.sent.at(-1), { type: "GET", what: "ages", room: "Alpha" });
  a.ws.push({ type: "ages", room: "Alpha", at: 1, startedAt: 0, width: 3, height: 1, tile: 1, cols: 3, rows: 1, minutes: raw.toString("base64") });
  const ages = await p1;
  assert.equal(await p2, ages);
  assert.equal(ages.minutes.constructor.name, "Uint16Array");
  assert.deepEqual([...ages.minutes], [0, 7, 0xffff]);

  // none resolves null; a second request after the answer is sent again.
  const p3 = a.bridge.get("thumb", "alpha");
  a.ws.push({ type: "none", what: "thumb", room: "alpha" });
  assert.equal(await p3, null);
  const p4 = a.bridge.get("thumb", "alpha");
  a.ws.push({ type: "thumb", room: "alpha", at: 1, width: 1, height: 1, png: "AA==" });
  assert.equal((await p4).png, "AA==");

  // 8 second timeout.
  const p5 = a.bridge.get("ages", "slow");
  const timer = a.timers.find(t => t.ms === 8000 && t.fn);
  assert(timer, "8 s timeout was not set");
  timer.fn();
  assert.equal(await p5, null);

  // Losing the bridge or the socket clears rooms and settles waiting requests with null.
  const p6 = a.bridge.get("ages", "pending");
  a.ws.onclose({ code: 1006 });
  assert.equal(await p6, null);
  assert.equal(a.bridge.connected, false);
  assert.equal(a.bridge.rooms.size, 0);

  // Routing: `active` goes to the frame that is in the room; the rest use the top window's socket.
  const top = makeFrame();
  const inner = makeFrame({ top: top.window });
  top.ws.push({ type: "bridge", connected: true });
  top.ws.push({ type: "rooms", rooms: [{ room: "Alpha", users: 1, active15: 1 }] });
  inner.ws.push({ type: "bridge", connected: true });
  top.window.flockRoomWorkspace = { primary: { name: "Main", client: { room: pub("Main") } }, rooms: [
    { name: "Inner", frame: { contentWindow: inner.window }, client: { room: pub("Inner") } },
    { name: "Alpha", client: { room: pub("alpha") } }] };
  assert.equal(inner.bridge.connected, true);
  assert.equal(inner.bridge.rooms.get("alpha").active15, 1, "frame reads the top window's rooms");
  const act = top.bridge.get("active", "inner");
  assert.deepEqual(inner.ws.sent.at(-1), { type: "GET", what: "active", room: "inner" });
  assert.equal(top.ws.sent.filter(m => m.what === "active").length, 0);
  inner.ws.push({ type: "active", room: "inner", users: [{ name: "u", minutes: 2 }], at: 1 });
  assert.equal(JSON.stringify((await act).users), JSON.stringify([{ name: "u", minutes: 2 }]));
  // A room with no frame falls back to the local socket.
  const local = top.bridge.get("active", "main");
  assert.deepEqual(top.ws.sent.at(-1), { type: "GET", what: "active", room: "main" });
  top.ws.push({ type: "none", what: "active", room: "main" });
  assert.equal(await local, null);
  // ages from a frame use the top window's socket.
  const viaTop = inner.bridge.get("ages", "alpha");
  assert.deepEqual(top.ws.sent.at(-1), { type: "GET", what: "ages", room: "alpha" });
  assert.equal(inner.ws.sent.filter(m => m.what === "ages").length, 0);
  top.ws.push({ type: "none", what: "ages", room: "alpha" });
  assert.equal(await viaTop, null);

  // Private, password, locked and unknown rooms are never named to the mod server.
  const priv = makeFrame();
  priv.ws.push({ type: "bridge", connected: true });
  priv.window.room = { name: "Secret", private: true };
  priv.window.flockRoomWorkspace = { lockedRooms: new Set(["locked"]), primary: { client: { room: priv.window.room } }, rooms: [
    { name: "Pw", password: "x", client: { room: pub("Pw") } },
    { name: "Locked", client: { room: pub("Locked") } },
    { name: "Unsure", client: { room: { name: "Unsure" } } },
    { name: "Entering", enterRequest: { room: "Entering", roompwd: "x" }, client: { room: pub("Entering") } }] };
  for (const [what, room] of [["ages", "Entering"], ["ages", "Secret"], ["active", "Secret"], ["ages", "Pw"], ["active", "locked"], ["ages", "Unsure"], ["ages", "Nowhere"]]) {
    assert.equal(await priv.bridge.get(what, room), null, what + " " + room);
  }
  assert.equal(priv.ws.sent.filter(m => m.type === "GET").length, 0, "no GET for a private room");
  // A frame in a password room asking through the top window is refused there too.
  const ptop = makeFrame();
  const pin = makeFrame({ top: ptop.window });
  ptop.ws.push({ type: "bridge", connected: true });
  ptop.window.flockRoomWorkspace = { primary: { client: { room: pub("Open") } }, rooms: [{ name: "Pw", password: "x", client: { room: pub("Pw") } }] };
  pin.window.room = pub("Pw");
  assert.equal(await pin.bridge.get("ages", "Pw"), null);
  assert.equal(ptop.ws.sent.filter(m => m.type === "GET").length + pin.ws.sent.filter(m => m.type === "GET").length, 0);

  // Existing behaviour: crown users and the remembered JOIN still work.
  top.socket.send({ type: "JOIN", room: "Main" });
  top.ws.close(); top.ws.open();
  assert.deepEqual(top.ws.sent.at(-1), { type: "JOIN", room: "Main" });
  top.ws.push({ type: "userJoined", user: { id: 1, name: "n", room: "Main" } });
  assert.equal(top.socket.users.size, 1);

  // Sync ranking from flockbridge: bad entries are skipped, guests and accounts stay apart, names ignore case.
  const rk = makeFrame();
  rk.ws.push({ type: "syncers", list: "nope" });
  assert.equal(rk.bridge.syncSpeed("Cat", false), null);
  rk.ws.push({ type: "syncers", list: [
    { name: "Cat", guest: false, kbps: 900 }, { name: "Ann", guest: true, kbps: 300 }, { name: "Ann", guest: false, kbps: 120 },
    { name: "Bad", guest: false, kbps: "fast" }, { name: "", guest: false, kbps: 5 }, { name: "Odd", kbps: 5 }, null] });
  assert.deepEqual(rk.events.slice(-1), ["syncers"]);
  assert.equal(rk.bridge.syncSpeed("cat", false), 900);
  assert.equal(rk.bridge.syncSpeed("Ann", true), 300);
  assert.equal(rk.bridge.syncSpeed("Ann", false), 120);
  assert.equal(rk.bridge.syncSpeed("Ann"), 120, "no flag means an account");
  assert.equal(rk.bridge.syncSpeed("Bad", false), null);
  assert.equal(rk.bridge.syncSpeed("Odd", false), null);
  rk.ws.push({ type: "bridge", connected: false, at: 9 });
  assert.equal(rk.bridge.syncSpeed("Cat", false), 900, "the server keeps the ranking when the bridge bot is away");
  rk.ws.onclose({ code: 1006 });
  assert.equal(rk.bridge.syncSpeed("Cat", false), 900, "kept when the mod server connection drops, e.g. in a private room");

  // The last ranking is cached, so the first sync after a restart has it before the server answers.
  const cache = new Map();
  const first = makeFrame({ store: cache });
  first.ws.push({ type: "syncers", list: [{ name: "Cat", guest: false, kbps: 900 }, { name: "Cat", guest: false, kbps: 1 }] });
  assert.equal(first.bridge.syncSpeed("Cat", false), 900, "the first entry for a name wins");
  const second = makeFrame({ store: cache });
  assert.equal(second.bridge.syncSpeed("Cat", false), 900, "loaded from the cache");
  const saved = JSON.parse(cache.get("flockbridge_syncers"));
  cache.set("flockbridge_syncers", JSON.stringify({ ...saved, at: Date.now() - 3 * 24 * 60 * 60 * 1000 - 5000 }));
  assert.equal(makeFrame({ store: cache }).bridge.syncSpeed("Cat", false), null, "a cache older than 3 days is ignored");
  cache.set("flockbridge_syncers", "not json");
  assert.equal(makeFrame({ store: cache }).bridge.syncSpeed("Cat", false), null);

  // A room frame reads the ranking its top window has.
  const rtop = makeFrame();
  const rin = makeFrame({ top: rtop.window });
  rtop.ws.push({ type: "syncers", list: [{ name: "Cat", guest: false, kbps: 900 }] });
  assert.equal(rin.bridge.syncSpeed("Cat", false), 900);

  // Order to ask for a board: priority list, then fastest measured, then modded, then FlockMod's order.
  const order = rk.context.bridgeOrderSyncList;
  const speeds = { Fast: 900, Mid: 300, Slow: 20 };
  const opts = { speedOf: n => speeds[n] ?? null, isModded: n => n === "Mod" };
  assert.deepEqual(order(["Plain", "Slow", "Mod", "Fast", "Mid", "Other"], opts), ["Fast", "Mid", "Slow", "Mod", "Plain", "Other"]);
  assert.deepEqual(order(["Plain", "Fast", "Pri"], { ...opts, priority: ["Pri"] }), ["Pri", "Fast", "Plain"]);
  assert.deepEqual(order(["B", "A", "C"]), ["B", "A", "C"], "no information keeps FlockMod's order");
  assert.deepEqual(order(["Mid", "Fast"], { speedOf: () => 5 }), ["Mid", "Fast"], "equal speeds keep FlockMod's order");
  assert.deepEqual(order([], opts), []);

  // The real handleRecommendedSync from injected.js, run on a frame that has a ranking.
  const hStart = injected.indexOf("    handleRecommendedSync(ui, syncList) {");
  const hEnd = injected.indexOf("\n    startConnectionMonitor", hStart);
  assert(hStart > 0 && hEnd > hStart, "handleRecommendedSync not found in injected.js");
  const hs = makeFrame();
  hs.ws.push({ type: "syncers", list: [{ name: "Cat", guest: false, kbps: 900 }, { name: "Gus", guest: true, kbps: 300 }, { name: "Gus", guest: false, kbps: 5 }] });
  const handler = vm.runInContext("({" + injected.slice(hStart, hEnd) + "})", hs.context).handleRecommendedSync;
  const sync = (settings, users, list) => {
    Object.assign(hs.window.modSettings, { serverConnection: true }, settings);
    const ui = { tries: 0, trySync() { this.tries++; } };
    const self = { room: { users }, firstSyncDone: false, handleRecommendedSync: handler };
    self.handleRecommendedSync(ui, list);
    return { order: ui.firstSyncOrder, tries: ui.tries, list };
  };
  const roomUsers = { Cat: { uid: 4 }, Gus: { uid: 0 }, Mod: { uid: 9, modded: true }, Plain: { uid: 2 } };
  let r = sync({}, roomUsers, ["Plain", "Mod", "Gus", "Cat"]);
  assert.deepEqual(r.order, ["Cat", "Gus", "Mod", "Plain"], "fastest account, then the guest of that name, then modded");
  assert.equal(r.tries, 1);
  assert.deepEqual(r.list, r.order, "FlockMod's own list is reordered in place too");
  assert.deepEqual(sync({}, { ...roomUsers, Gus: { uid: 3 } }, ["Gus", "Cat"]).order, ["Cat", "Gus"], "an account called Gus is not the ranked guest Gus; its 5 KB/s counts");
  assert.deepEqual(sync({ syncPriorityList: ["Plain"] }, roomUsers, ["Cat", "Plain"]).order, ["Cat", "Plain"], "an old saved priority list is ignored");
  assert.deepEqual(sync({ bestSync: false }, roomUsers, ["Plain", "Mod", "Cat"]).order, ["Cat", "Mod", "Plain"], "an old saved bestSync off is ignored: the ranking follows the mod server");
  assert.deepEqual(sync({ serverConnection: false }, roomUsers, ["Plain", "Cat"]).order, ["Plain", "Cat"], "no mod server, no ranking");
  assert.deepEqual(sync({}, undefined, ["A", "B"]).order, ["A", "B"]);
  assert.equal(sync({}, roomUsers, []).tries, 0);

  // Leaving a room (back to the lobby, or into a private room) keeps the mod server connection.
  // A fresh socket drops the old room on the server and sends nothing about where the user is now.
  {
    const f = makeFrame();
    f.socket.send({ type: "JOIN", id: "u1", name: "D", room: "z" });
    assert.deepEqual(f.ws.sent.map(m => m.room), ["z"]);
    f.ws.push({ type: "bridge", connected: true, at: 1 });
    FakeWebSocket.last = null;
    f.socket.leaveRoom();
    const fresh = FakeWebSocket.last;
    assert.ok(fresh && fresh !== f.ws, "a new socket replaces the one that joined z");
    assert.equal(f.ws.readyState, 3, "the old socket is closed, so the server drops z");
    fresh.open();
    assert.deepEqual(fresh.sent, [], "nothing is sent on the new socket, not even the old room");
    assert.equal(f.socket.lastJoin, null);
    fresh.push({ type: "bridge", connected: true, at: 2 });
    assert.equal(f.bridge.connected, true, "the bridge stays usable for the join menu counts");
    FakeWebSocket.last = null;
    f.socket.leaveRoom();
    assert.equal(FakeWebSocket.last, null, "already connected with no room: no needless reconnect");
  }

  // The room join handler leaves the room on the mod server for the lobby and private rooms, never disconnects.
  {
    const branch = injected.match(/serverConnection && !modRoomIsPublic\(this\.room\)\) \{([\s\S]*?)\} else if/);
    assert.ok(branch, "join handler branch for rooms that are not shared");
    assert.ok(/modsocket\.leaveRoom\(\)/.test(branch[1]) && !/disconnect\(\)/.test(branch[1]), branch[1]);
  }

  console.log("bridge-link tests passed");
})().catch(error => { console.error(error); process.exit(1); });
