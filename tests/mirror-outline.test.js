// Checks that the Mirror area and its mirror lines stay visible, as thin dashes, across the board's zoom range.
// Zooms the outline the way the board does in headless Chrome and counts orange pixels along each line.
// Run: node tests/mirror-outline.test.js  (Node 22+, exits 1 on failure)
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { setTimeout: delay } = require("timers/promises");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8").replace(/\r\n/g, "\n");
const css = read("extension/flockmod.css");
// The real outline builder, so the markup under test is what the app creates.
const source = read("extension/room-workspace.js");
const draw = /\n    drawOutline\(slot, \{ x, y, w, h \}\) \{[\s\S]*?\n    \}\n/.exec(source)[0];
const element = /\n  function element\([\s\S]*?\n  \}\n/.exec(source)[0];
const lines = /\n  function outlineLines\([\s\S]*?\n  \}\n/.exec(source)[0];

// flockmod.css takes its colours from the page theme; stand in for FlockMod's --bs-* variables
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff;overflow:hidden}
#board{position:absolute;left:0;top:0;transform-origin:0 0}#cursors{position:absolute;transform:translateZ(0)}
:root{--bs-orange:#ff8c42;--bs-primary:#ff8c42}${css}</style>
<div id="board"><div id="cursors"></div></div><script>
${element}${lines}
const panel = { mode: "both", syncHandles() {}, ${draw} };
const board = { scale: 1, cursorContainer: [document.getElementById("cursors")] };
const handlers = [];
const $ = () => ({ on: (_, f) => handlers.push(f), off() {} });
const slot = { connected: false, source: { client: { room: { board }, $ } } };
let area;
window.zoom = scale => {
  // About 400 x 300 screen px. Whole board px, since the browser snaps boxes to them.
  const onBoard = screen => Math.max(1, Math.round(screen / scale));
  area = { x: onBoard(41), y: onBoard(43), w: onBoard(400), h: onBoard(300) };
  board.scale = scale;
  document.getElementById("board").style.transform = "scale(" + scale + ") rotate(0deg) translateZ(0)";
  panel.drawOutline(slot, area);
  slot.outline.dataset.state = "on";
  slot.outline.style.animation = "none";
  handlers.forEach(f => f());
  return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80))));
};
// For each line: how much of its length is painted, and how thick the paint is.
window.measure = async data => {
  const image = new Image();
  image.src = "data:image/png;base64," + data;
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const ink = (x, y) => { const i = (y * canvas.width + x) * 4; return pixels[i] - pixels[i + 2] > 30; };
  const line = (horizontal, at, from, to) => {
    let painted = 0, thickness = 0, total = 0;
    for (let along = from; along < to; along++) {
      // Stay clear of the other axis line, which crosses at the middle.
      if (Math.abs(along - (from + to) / 2) < 6) continue;
      total++;
      let here = 0;
      for (let across = at - 4; across <= at + 4; across++) if (horizontal ? ink(along, across) : ink(across, along)) here++;
      if (here) painted++;
      thickness = Math.max(thickness, here);
    }
    return { cover: painted / total, thickness };
  };
  const at = value => Math.round(value * board.scale);
  const left = at(area.x), top = at(area.y), right = at(area.x + area.w), bottom = at(area.y + area.h);
  return { top: line(true, top, left + 8, right - 8), bottom: line(true, bottom, left + 8, right - 8),
    left: line(false, left, top + 8, bottom - 8), right: line(false, right, top + 8, bottom - 8),
    axisX: line(false, at(area.x + area.w / 2), top + 8, bottom - 8),
    axisY: line(true, at(area.y + area.h / 2), left + 8, right - 8) };
};
</script>`;

const chrome = [process.env.FLOCK_TEST_BROWSER, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find(p => p && fs.existsSync(p));

(async () => {
  if (!chrome) throw new Error("no Chrome/Edge found");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mirror-outline-"));
  const file = path.join(dir, "page.html");
  fs.writeFileSync(file, html);
  const browser = spawn(chrome, ["--headless=new", "--mute-audio", "--remote-debugging-port=0",
    "--window-size=600,500", `--user-data-dir=${path.join(dir, "profile")}`, "file:///" + file.replace(/\\/g, "/")],
    { stdio: "ignore" });
  let failed = 0;
  try {
    const portFile = path.join(dir, "profile", "DevToolsActivePort");
    let target;
    for (let i = 0; i < 100 && !target; i++) {
      await delay(100);
      if (!fs.existsSync(portFile)) continue;
      const port = fs.readFileSync(portFile, "utf8").split("\n")[0];
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())
        .find(t => t.type === "page" && t.url.endsWith("page.html"));
    }
    if (!target) throw new Error("browser did not open the page");
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const pending = new Map();
    let id = 0;
    socket.onmessage = ({ data }) => { const m = JSON.parse(data); pending.get(m.id)?.(m); };
    const cdp = (method, params = {}) => new Promise((resolve, reject) => {
      pending.set(++id, m => m.error ? reject(new Error(m.error.message)) : resolve(m.result));
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => {
      const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    await cdp("Emulation.setDeviceMetricsOverride", { width: 600, height: 500, deviceScaleFactor: 1, mobile: false });
    while (await evaluate("typeof window.measure") !== "function") await delay(50);
    for (const scale of [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4.25, 5, 6.5, 8, 10, 13]) {
      await evaluate(`zoom(${scale})`);
      const { data } = await cdp("Page.captureScreenshot", { format: "png" });
      if (process.env.MIRROR_SHOTS) fs.writeFileSync(path.join(process.env.MIRROR_SHOTS, `zoom-${scale}.png`), data, "base64");
      const lines = await evaluate(`measure("${data}")`);
      // Dashed and sparse: some of each line is painted, most of it is not, and it stays thin.
      const bad = Object.entries(lines).filter(([, l]) => l.cover < 0.2 || l.cover > 0.55 || l.thickness > 2);
      if (bad.length) failed++;
      console.log(`${bad.length ? "FAIL" : "ok  "} zoom ${scale}: ` + Object.entries(lines)
        .map(([name, l]) => `${name} ${Math.round(l.cover * 100)}%/${l.thickness}px`).join(", "));
    }
    socket.close();
  } finally {
    browser.kill();
    await delay(500);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  process.exit(failed ? 1 : 0);
})().catch(error => { console.error("FAIL: " + error.message); process.exit(1); });
