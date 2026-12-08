// First-run question about the mod server: shown once, and only to people who haven't turned it on.
// Run: node --preserve-symlinks-main tests/mod-ask.test.js  (exits 1 on failure)
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../extension/injected.js"), "utf8");
const start = source.indexOf("function askModServer(");
const end = source.indexOf("// A short wiggle on the crown button");
assert.ok(start > 0 && end > start, "askModServer not found");
const pubStart = source.indexOf("// This frame's room workspace and the top window's");
const pubEnd = source.indexOf("class ModSocket{");
assert.ok(pubStart > 0 && pubEnd > pubStart, "modRoomIsPublic not found");
const code = source.slice(pubStart, pubEnd) + source.slice(start, end);

function run({ settings, top = true, guest = false, connected = false, isPrivate = false, modsocket: withSocket = false } = {}) {
  const log = { saved: [], connects: 0, joins: [], cards: [], keys: [] };
  const listeners = {};
  const card = {
    className: "", removed: false,
    setAttribute() {},
    addEventListener(type, fn) { log.keys.push(fn); },
    set innerHTML(html) { card.html = html; },
    remove() { card.removed = true; },
    querySelector: sel => (listeners[sel] ||= { addEventListener(type, fn) { this.click = fn; }, focus() {} })
  };
  const window = { modSettings: settings, flockMirrorGuest: guest, room: connected ? { connected: true, name: "lounge", private: isPrivate, myself: { username: "me" } } : null };
  window.top = top ? window : {};
  const document = {
    createElement: () => (log.cards.push(card), card),
    querySelector: () => (log.cards.length && !card.removed ? card : null),
    body: { appendChild() {} },
    addEventListener() {},
    removeEventListener() {}
  };
  class ModSocket { disconnect() { log.disconnects = (log.disconnects || 0) + 1; } connect() { log.connects++; } send(m) { log.joins.push(m); } }
  const context = { window, document, console, ModSocket, modsocket: withSocket ? new ModSocket() : null, saveSettings: s => log.saved.push(JSON.parse(JSON.stringify(s))) };
  vm.runInNewContext(code + "\naskModServer();", context);
  return { log, listeners, context, window };
}

// Already answered: nothing.
let r = run({ settings: { modAsked: true, serverConnection: false } });
assert.equal(r.log.cards.length, 0);

// Already turned on: asked once, with "Keep on" and "Turn off", and keeping it on connects nothing new.
r = run({ settings: { modAsked: false, serverConnection: true }, connected: true });
assert.equal(r.log.cards.length, 1);
assert.match(r.log.cards[0].html, /Keep on/);
// Same three points as the Mod Settings card, and the privacy sentence stays.
for (const point of ["Active users listed", "👑 next to your name", "Improved sync speed"]) {
  assert.ok(r.log.cards[0].html.includes("<li>" + point + "</li>"), "missing bullet: " + point);
}
assert.match(r.log.cards[0].html, /username and room name/);
assert.match(r.log.cards[0].html, /Only public rooms are shared/);
r.listeners[".dModAskYes"].click();
assert.equal(r.window.modSettings.serverConnection, true);
assert.equal(r.window.modSettings.modAsked, true);
assert.equal(r.log.connects, 0);
r = run({ settings: { modAsked: false, serverConnection: true }, modsocket: true });
r.listeners[".dModAskNo"].click();
assert.equal(r.window.modSettings.serverConnection, false);
assert.equal(r.log.disconnects, 1, "turning it off disconnects, so the active marks go away");

// Room frames and the mirror guest never ask.
assert.equal(run({ settings: { modAsked: false }, top: false }).log.cards.length, 0);
assert.equal(run({ settings: { modAsked: false }, guest: true }).log.cards.length, 0);
assert.equal(run({}).log.cards.length, 0, "no settings yet");

// The text says what is sent, and the question is plain.
r = run({ settings: { modAsked: false, serverConnection: false } });
assert.equal(r.log.cards.length, 1);
assert.match(r.log.cards[0].html, /username and room name/);
assert.match(r.log.cards[0].html, /Only public rooms are shared/);
assert.ok(!/[–—]/.test(r.log.cards[0].html), "no dashes in the text");

// Turn on: saved, connected, and joins the room you're already in.
r = run({ settings: { modAsked: false, serverConnection: false }, connected: true });
r.listeners[".dModAskYes"].click();
assert.equal(r.window.modSettings.serverConnection, true);
assert.equal(r.window.modSettings.modAsked, true);
assert.equal(r.log.saved.length, 1);
assert.equal(r.log.connects, 1);
assert.deepEqual(r.log.joins.map(j => [j.type, j.name, j.room]), [["JOIN", "me", "lounge"]]);

// No thanks: saved as off, nothing connects, never asked again.
for (const how of ["no"]) {
  r = run({ settings: { modAsked: false, serverConnection: false }, connected: true });
  r.listeners[".dModAskNo"].click();
  assert.equal(r.window.modSettings.serverConnection, false, how);
  assert.equal(r.window.modSettings.modAsked, true, how);
  assert.equal(r.log.connects, 0, how);
}
// Private rooms are never sent: turning it on in one connects but joins nothing.
r = run({ settings: { modAsked: false, serverConnection: false }, connected: true, isPrivate: true });
r.listeners[".dModAskYes"].click();
assert.equal(r.window.modSettings.serverConnection, true);
assert.deepEqual(r.log.joins, [], "a private room must not be sent to the mod server");
console.log("PASS mod ask");

