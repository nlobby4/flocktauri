// Checks what the app is told for Discord status, and that a hidden room's name never leaves the page.
// Run: node tests/discord-status.test.js  (exits 1 on failure)
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../src-tauri/src/discord-status.js"), "utf8");
const SECRET = "sekrit-room";

const room = (extra = {}) => ({
  name: "lounge", connected: true, private: false,
  myself: { username: "me" }, users: { alice: {}, bob: {} }, ...extra
});

function page({ tauri = true, ...globals } = {}) {
  const p = { calls: [], timers: [], store: {}, now: 1000000, fail: null };
  const window = {
    localStorage: { getItem: key => p.store[key] ?? null },
    setInterval: (fn, ms) => p.timers.push({ fn, ms }),
    ...globals
  };
  if (tauri) window.__TAURI_INTERNALS__ = {
    invoke(command, args) {
      p.calls.push({ command, status: JSON.parse(JSON.stringify(args.status)) });
      if (p.fail === "throw") throw new Error("no");
      return p.fail === "reject" ? Promise.reject(new Error("no")) : Promise.resolve();
    }
  };
  p.window = window;
  vm.runInNewContext(source, { window, console: { error() {} }, Date: { now: () => p.now } });
  p.tick = async () => {
    p.timers[0].fn();
    await new Promise(resolve => setImmediate(resolve));
    return p.calls.at(-1)?.status;
  };
  return p;
}

const privateStatus = { details: "Drawing in a private room", state: null, start: 1000 };

(async () => {
  let p = page({ room: room() });
  assert.equal(p.timers[0].ms, 5000);
  assert.deepEqual(await p.tick(), { details: "Currently drawing in lounge", state: "3 people in the room", start: 1000, url: "https://flockmod.com/r/lounge" });
  assert.equal(p.calls[0].command, "discord_status");

  // No resend while unchanged; start stays put as time passes and people come and go.
  p.now += 60000;
  await p.tick();
  assert.equal(p.calls.length, 1);
  p.window.room.users = {};
  assert.deepEqual(await p.tick(), { details: "Currently drawing in lounge", state: "1 person in the room", start: 1000, url: "https://flockmod.com/r/lounge" });
  p.window.room.users = { alice: {} };
  assert.equal((await p.tick()).state, "2 people in the room");
  // You are counted once even if listed, and your mirror guest is not counted.
  p.window.room.users = { me: {}, alice: {}, guest7: {} };
  p.window.flockMirrorGuestName = () => "guest7";
  assert.equal((await p.tick()).state, "2 people in the room");

  // A room change restarts the clock, and so does leaving and coming back.
  p.window.room.name = "studio";
  assert.equal((await p.tick()).start, 1060);
  p.window.room.connected = false;
  assert.deepEqual(await p.tick(), { details: "Browsing rooms", state: null, start: 1060 });
  p.now += 1000;
  assert.equal((await p.tick()).start, 1060);
  p.now -= 1000;
  p.window.room.connected = true;
  p.now += 5000;
  assert.equal((await p.tick()).start, 1065);

  // The link is escaped, and only public rooms get one (private statuses are compared exactly above).
  assert.equal((await page({ room: room({ name: "my room?" }) }).tick()).url, "https://flockmod.com/r/my%20room%3F");

  // A password room entered without typing the password still never carries the name.
  for (const globals of [
    { room: room({ name: SECRET, password: "pw" }) },
    { room: room({ name: SECRET.toUpperCase() }), flockRoomWorkspace: { lockedRooms: new Set([SECRET]) } }
  ]) {
    const locked = page(globals);
    assert.equal((await locked.tick()).details, "Drawing in a private room");
    assert.ok(!JSON.stringify(locked.calls).toLowerCase().includes(SECRET));
  }

  // Switching between open boards and back keeps each room's timer.
  p.now += 5000;
  p.window.room.name = "annex";
  assert.equal((await p.tick()).start, 1070);
  p.window.room.name = "studio";
  assert.equal((await p.tick()).start, 1065);

  // Hidden, unknown visibility, and password rooms never carry the name.
  for (const hidden of [true, undefined, null, 0, "false"]) {
    p = page({ room: room({ name: SECRET, private: hidden }) });
    assert.deepEqual(await p.tick(), privateStatus, "private = " + String(hidden));
    assert.ok(!JSON.stringify(p.calls).includes(SECRET));
  }
  const slot = (extra, roomExtra) => ({ connected: true, password: "", client: { room: room(roomExtra) }, ...extra });
  p = page({ room: room(), flockRoomWorkspace: { active: slot({ password: "pw" }, { name: SECRET }) } });
  assert.deepEqual(await p.tick(), privateStatus);
  assert.ok(!JSON.stringify(p.calls).includes(SECRET));

  // The active room wins over window.room, with the guest looked up in its own frame.
  p = page({
    room: room(),
    flockMirrorGuestName: () => null,
    flockRoomWorkspace: { active: slot({ frame: { contentWindow: { flockMirrorGuestName: () => "bob" } } }, { name: "annex" }) }
  });
  assert.deepEqual(await p.tick(), { details: "Currently drawing in annex", state: "2 people in the room", start: 1000, url: "https://flockmod.com/r/annex" });
  p.window.flockRoomWorkspace.active.connected = false;
  assert.equal((await p.tick()).details, "Browsing rooms");

  // Disconnected, or no room object yet.
  for (const globals of [{ room: room({ connected: false }) }, {}]) {
    p = page(globals);
    assert.deepEqual(await p.tick(), { details: "Browsing rooms", state: null, start: 1000 });
    await p.tick();
    assert.equal(p.calls.length, 1);
  }

  // Setting off clears the browsing status too.
  p = page({});
  p.store.mod_settings = JSON.stringify({ discordStatus: false });
  assert.equal(await p.tick(), null);

  // Setting off sends null; turning it on keeps the time the room was entered.
  p = page({ room: room() });
  p.store.mod_settings = JSON.stringify({ discordStatus: false });
  assert.equal(await p.tick(), null);
  p.now += 30000;
  p.store.mod_settings = JSON.stringify({ discordStatus: true });
  assert.equal((await p.tick()).start, 1000);
  p.store.mod_settings = "not json";
  await p.tick();
  assert.equal(p.calls.length, 2, "bad settings JSON counts as on");

  // Without Tauri nothing is scheduled.
  assert.equal(page({ tauri: false, room: room() }).timers.length, 0);

  // A failed call (rejected or thrown) is sent again, then left alone once it succeeds.
  for (const fail of ["reject", "throw"]) {
    p = page({ room: room() });
    p.fail = fail;
    await p.tick();
    await p.tick();
    assert.equal(p.calls.length, 2, fail);
    p.fail = null;
    await p.tick();
    await p.tick();
    assert.equal(p.calls.length, 3, fail);
  }

  // A broken page never throws out of the timer.
  p = page({ flockRoomWorkspace: { active: {} } });
  await p.tick();
  assert.equal(p.calls.length, 0);

  console.log("PASS discord status");
})().catch(error => { console.error(error); process.exit(1); });
