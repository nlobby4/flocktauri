// The mod server is on by default with no first-run popup; a past "No thanks" or a later switch-off is kept.
// Run: node --preserve-symlinks-main tests/mod-ask.test.js  (exits 1 on failure)
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../extension/injected.js"), "utf8");
const start = source.indexOf("const STORAGE_KEY = 'mod_settings';");
const end = source.indexOf("// Data the \"flockbridge\" bot");
assert.ok(start > 0 && end > start, "loadSettings not found");
const code = source.slice(start, end);

assert.ok(!/askModServer|dModAsk/.test(source), "the first-run popup is gone");

function frame(store) {
  const context = {
    localStorage: { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; } },
    FIRST_RUN_PALETTE: { bg: "#000" },
    normalizePalette: p => p || { bg: "#111" },
    console
  };
  vm.runInNewContext(code + "\nresult = loadSettings();", context);
  return { settings: context.result, save: s => context.saveSettings(s) };
}
function load(stored) {
  return frame(stored === undefined ? {} : { mod_settings: JSON.stringify(stored) }).settings;
}

// New install: on.
assert.equal(load().serverConnection, true);
// Old install that never answered the question (old default was off): turned on.
assert.equal(load({ serverConnection: false }).serverConnection, true);
assert.equal(load({ serverConnection: false, modAsked: false }).serverConnection, true);
// Said "No thanks", or switched it off in Mod Settings afterwards: stays off.
assert.equal(load({ serverConnection: false, modAsked: true }).serverConnection, false);
// Said yes: stays on.
assert.equal(load({ serverConnection: true, modAsked: true }).serverConnection, true);
// Once loaded, a later switch-off in Mod Settings saves with modAsked set, so it sticks.
assert.equal(load().modAsked, true);
// Two room frames share storage. Frame B loaded while the server was on; frame A turns it off.
// A later Mirror or theme save in frame B must not turn it back on.
const store = { mod_settings: JSON.stringify({ serverConnection: true, modAsked: true }) };
const a = frame(store), b = frame(store);
a.settings.serverConnection = false;
a.save(a.settings);
b.settings.mirrorMode = "x";
b.save(b.settings);
const saved = JSON.parse(store.mod_settings);
assert.equal(saved.serverConnection, false, "an old copy in another frame keeps the switch-off");
assert.equal(saved.mirrorMode, "x", "the other frame's own change is saved");
assert.equal(b.settings.serverConnection, false, "the other frame picks up the newer value");
console.log("PASS mod server default");
