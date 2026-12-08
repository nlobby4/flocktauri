// Checks that new-window links go to the default browser (open_external) instead of a popup window.
// Run: node tests/external-links.test.js  (exits 1 on failure)
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../src-tauri/src/external-links.js"), "utf8");

function page({ tauri = true } = {}) {
  const p = { calls: [], native: [], listeners: {} };
  const window = {
    location: { href: "https://flockmod.com/draw/" },
    open(...args) { p.native.push(args); return "popup"; },
    addEventListener(type, fn, capture) { assert.equal(capture, true); p.listeners[type] = fn; }
  };
  if (tauri) window.__TAURI_INTERNALS__ = {
    invoke(command, args) { p.calls.push({ command, ...args }); return Promise.resolve(); }
  };
  vm.runInNewContext(source, { window, URL, Promise });
  p.window = window;
  p.click = (attrs, init = {}) => {
    const link = {
      target: attrs.target || "",
      href: attrs.href,
      getAttribute: name => (name === "data-url" ? attrs.dataUrl ?? null : null)
    };
    const event = {
      type: "click", button: 0, ctrlKey: false, shiftKey: false, metaKey: false, ...init,
      target: { closest: sel => (sel === "a[href]" ? link : null) },
      prevented: false, stopped: false,
      preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }
    };
    p.listeners[event.type === "auxclick" ? "auxclick" : "click"](event);
    return event;
  };
  return p;
}

let p = page();
// window.open with a web link goes to the browser.
assert.equal(p.window.open("https://youtube.com/watch?v=x", "_blank"), null);
assert.deepEqual(p.calls, [{ command: "open_external", url: "https://youtube.com/watch?v=x" }]);
assert.equal(p.native.length, 0);
// Relative links resolve against the page.
p.window.open("/help/", "_blank");
assert.equal(p.calls[1].url, "https://flockmod.com/help/");
// Data URLs (gallery image export) and named targets keep the stock behaviour.
assert.equal(p.window.open("data:image/png;base64,AAA", "_blank"), "popup");
assert.equal(p.window.open("https://flockmod.com/x", "someFrame"), "popup");
assert.equal(p.native.length, 2);
assert.equal(p.calls.length, 2);

// Chat link with target=_blank: real address from data-url, page doesn't navigate.
p = page();
let ev = p.click({ href: "https://flockmod.com/url?u=abc", dataUrl: "https://example.com/a", target: "_blank" });
assert.ok(ev.prevented && ev.stopped);
assert.deepEqual(p.calls, [{ command: "open_external", url: "https://example.com/a" }]);
// Middle click on a plain link also goes out.
ev = p.click({ href: "https://example.com/b" }, { type: "auxclick", button: 1 });
assert.equal(p.calls[1].url, "https://example.com/b");
// Ordinary same-tab links and javascript: links are left alone.
ev = p.click({ href: "https://flockmod.com/r/lounge" });
assert.equal(ev.prevented, false);
ev = p.click({ href: "javascript:void(0)", target: "_blank" });
assert.equal(ev.prevented, false);
// Shift, ctrl or middle click on FlockMod's href="#" buttons, or a link back to this page, stays in the app.
for (const href of ["#", "https://flockmod.com/draw/#tools", "https://flockmod.com/draw/"]) {
  ev = p.click({ href }, { shiftKey: true });
  assert.equal(ev.prevented, false, href);
  ev = p.click({ href }, { type: "auxclick", button: 1 });
  assert.equal(ev.prevented, false, href);
}
// A window object passed to window.open (FlockMod's Open image) is not a link.
assert.equal(p.window.open({ toString: () => "[object Window]" }, "_blank"), "popup");
// Right click does nothing.
ev = p.click({ href: "https://example.com/c", target: "_blank" }, { button: 2 });
assert.equal(ev.prevented, false);
assert.equal(p.calls.length, 2);

// Outside the app (plain browser) the script does nothing.
p = page({ tauri: false });
assert.equal(p.window.open("https://example.com", "_blank"), "popup");
assert.equal(p.listeners.click, undefined);

console.log("external-links: all checks passed");
