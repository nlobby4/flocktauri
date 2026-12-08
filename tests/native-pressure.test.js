// Checks how FlockMod 13.5.12's own pen renders a pressure stroke from another
// user: the width should follow pressure and, at 50% opacity, the stroke should
// be one even layer with no darker joins between pressure segments. Our own
// canvas (BrushPenModded) must do the same, and our own pen packets must carry
// the per-point pressure. Run with Node 22+ and Chrome, or set FLOCK_TEST_BROWSER.
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

process.chdir(path.resolve(__dirname, ".."));
const chrome = process.env.FLOCK_TEST_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const extension = process.env.FLOCK_TEST_EXTENSION || "extension";
const files = new Map([
  ["/draw/js/fm/flockmod.js", extension + "/flockmod.js"],
  ["/test/mirror-strokes.js", extension + "/mirror-strokes.js"],
  ["/test/mirror-images.js", extension + "/mirror-images.js"],
  ["/test/room-workspace.js", extension + "/room-workspace.js"],
  ["/test/injected.js", extension + "/injected.js"],
  ["/test/workspace.css", extension + "/flockmod.css"]
]);
const pending = new Map();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "flock-browser-"));
const failures = [];
const expect = (ok, message) => {
  console.log((ok ? "ok   " : "FAIL ") + message);
  if (!ok) failures.push(message);
};

function asset(path) {
  if (!pending.has(path)) {
    pending.set(path, fetch("https://flockmod.com" + path, { signal: AbortSignal.timeout(13000) }).then(async r => ({
      status: r.status, type: r.headers.get("content-type") || "application/octet-stream",
      data: Buffer.from(await r.arrayBuffer())
    })));
  }
  return pending.get(path);
}

// One room with one other user, "painter", whose strokes arrive as BC packets.
function mockSockets() {
  localStorage.setItem("quickLaunch", "true");
  if (!localStorage.getItem("mod_settings")) localStorage.setItem("mod_settings", JSON.stringify({ modAsked: true, serverConnection: false }));
  if (!localStorage.getItem("fmod.session")) {
    localStorage.setItem("fmod.session", '{"username":"Tester","token":null,"rank":"UU"}');
  }
  window.WebSocket = class {
    static OPEN = 1;
    OPEN = 1;
    readyState = 0;
    packets = [];
    constructor() {
      window.testSocket = this;
      setTimeout(() => {
        this.readyState = 1;
        this.onopen?.();
        this.emit({ command: "WELCOME" });
      });
    }
    emit(packet) {
      setTimeout(() => this.onmessage?.({ data: JSON.stringify(packet) }));
    }
    send(raw) {
      for (const part of raw.split("\t")) this.receiveClient(JSON.parse(part));
    }
    receiveClient(p) {
      this.packets.push(p);
      if (p.command === "LOBBY" && p.option === "ROOMS") {
        setTimeout(() => this.emit({ command: "LOBBY", option: "ROOMS", rooms: [{
          name: "alpha", type: "N", background: "#e6e6e6", size: "SM", password: "", usercount: 1, description: "", users: []
        }] }), 300);
      }
      if (p.command === "LOBBY" && p.option === "RESUME") {
        this.emit({ command: "LOBBY", option: "RESUME", code: "OK", username: p.username, uid: 1, rank: "RU", remembered: true });
      }
      if (p.command === "LOBBY" && p.option === "ENTER") {
        this.emit({
          command: "ENTERED", room: p.room, sessionId: p.room, capacity: 20, description: "",
          hidden: false, size: "SM", type: "N", numlayers: 1, background: "#eeeeee", lockedlayers: [],
          you: { name: p.username, rank: "UU", muted: false, silenced: false,
            privileges: { chat: true, draw: true, pload: true, sendprivatemessages: true }, tools: {} }
        });
        this.emit({ command: "INTHEROOM", users: [], isquickreconnect: false });
        this.emit({ command: "JOINED", username: "painter", rank: "UU" });
      }
      if (p.command === "USERSET" && p.action === "Leave") this.emit({ command: "YOULEFT" });
    }
    close() {
      this.readyState = 3;
      this.onclose?.({ code: 1000 });
    }
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (files.has(url.pathname)) {
      res.setHeader("Content-Type", url.pathname.endsWith(".js") ? "text/javascript" : "text/css");
      res.end(fs.readFileSync(files.get(url.pathname)));
    } else if (url.pathname === "/test/socket.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end("(" + mockSockets.toString() + ")()");
    } else if (url.pathname === "/draw/") {
      const scripts = ["/draw/js/fm/flockmod.js", "/test/mirror-strokes.js", "/test/mirror-images.js",
        "/test/room-workspace.js", "/test/injected.js"];
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      const html = (await asset("/draw/")).data.toString("utf8");
      res.end(html.replace("<head>", '<head><script src="/test/socket.js"></script><link rel="stylesheet" href="/test/workspace.css">')
        .replace(/<script[^>]+src="\/draw\/js\/fm\/flockmod[^>]+><\/script>/,
          scripts.map(src => `<script src="${src}"></script>`).join("")));
    } else if (url.pathname.startsWith("/draw/") || url.pathname.startsWith("/favicon")) {
      const { status, type, data } = await asset(url.pathname);
      res.writeHead(status, { "Content-Type": type });
      res.end(data);
    } else {
      res.writeHead(404);
      res.end();
    }
  } catch (error) {
    console.error(req.url, error.message);
    res.writeHead(502);
    res.end();
  }
});

async function until(check, label, timeout = 35000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for " + label);
}

// One stroke left to right: 41 points, pressure 0.2 -> 1.0 -> 0.3.
const STROKE = Array.from({ length: 41 }, (_, i) => ({
  x: 100 + 10 * i,
  p: Math.round((i <= 20 ? 0.2 + 0.8 * i / 20 : 1 - 0.7 * (i - 20) / 20) * 100) / 100
}));
const SIZE = 30;
const ALPHA = 0.5;

// Reads layer 0 around the stroke at row y: per-column thickness and the alpha
// of every touched pixel. Runs in the page.
function measure(y, xs) {
  const ctx = room.board.getContext(0);
  const top = y - 40, data = ctx.getImageData(0, top, ctx.canvas.width, 81).data, width = ctx.canvas.width;
  const at = (x, row) => data[(row * width + x) * 4 + 3];
  const thickness = x => { let n = 0; for (let row = 0; row < 81; row++) if (at(x, row) > 0) n++; return n; };
  const alphas = [];
  for (let row = 0; row < 81; row++) for (let x = 0; x < width; x++) if (at(x, row) > 0) alphas.push(at(x, row));
  alphas.sort((a, b) => a - b);
  // Interior pixels: inside the stroke away from its anti-aliased edge.
  const interior = [];
  for (let row = 3; row < 78; row++) for (let x = 3; x < width - 3; x++) {
    if (at(x, row) && at(x, row - 3) && at(x, row + 3) && at(x - 3, row) && at(x + 3, row)) interior.push(at(x, row));
  }
  interior.sort((a, b) => a - b);
  const stats = list => list.length ? { count: list.length, min: list[0], median: list[list.length >> 1], max: list[list.length - 1] } : { count: 0 };
  return { widths: Object.fromEntries(xs.map(x => [x, thickness(x)])), all: stats(alphas), interior: stats(interior) };
}

let browser;
let devtools;
async function check() {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const app = "http://127.0.0.1:" + server.address().port + "/draw/";
  browser = spawn(chrome, ["--headless", "--mute-audio", "--no-sandbox", "--disable-gpu", "--disable-software-rasterizer",
    "--disable-background-networking", "--no-first-run", "--remote-debugging-port=0",
    "--user-data-dir=" + profile, "about:blank"], { windowsHide: true, stdio: "ignore" });
  once(browser, "exit").catch(() => {});
  const port = await until(() => {
    const portFile = path.join(profile, "DevToolsActivePort");
    return fs.existsSync(portFile) && fs.readFileSync(portFile, "utf8").split("\n")[0];
  }, "browser", 10000);
  const [tab] = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  devtools = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    devtools.onopen = resolve;
    devtools.onerror = reject;
  });
  let counter = 0;
  const callbacks = new Map();
  devtools.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method === "Runtime.exceptionThrown") {
      const description = msg.params.exceptionDetails.exception?.description;
      if (description && description !== "Event") console.error("Page error:", description);
    }
    if (msg.id && callbacks.has(msg.id)) {
      const callback = callbacks.get(msg.id);
      callbacks.delete(msg.id);
      callback(msg);
    }
  };
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++counter;
    callbacks.set(id, ({ result, error }) => error ? reject(new Error(error.message)) : resolve(result));
    devtools.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception.description);
    return result.value;
  };
  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Network.enable");
  await cdp("Network.setBlockedURLs", { urls: ["https://*", "wss://*"] });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await cdp("Page.navigate", { url: app });
  await until(() => evaluate("!!window.UI?.loginDialog?.active"), "room picker", 22000);
  await evaluate(`document.querySelector('#loginRoom').value = 'alpha'; document.querySelector('a[name="loginbutton"]').click()`);
  await until(() => evaluate("!!(window.room?.board && room.users?.painter)"), "joining with painter in the room");

  const xs = [110, 120, 300, 480];
  const report = (label, m) => {
    console.log(label + " widths (px) at x=" + xs.join("/") + ": " + xs.map(x => m.widths[x]).join("/"));
    console.log(label + " alpha all pixels:      " + JSON.stringify(m.all));
    console.log(label + " alpha interior pixels: " + JSON.stringify(m.interior));
  };

  // Remote path: the painter's packets go through CmdBC -> FrameBuffer -> PenSurface -> vanilla BrushPen.
  const y = 200;
  await evaluate(`(() => { const c = room.board.getContext(0); c.clearRect(0, 0, c.canvas.width, c.canvas.height); })()`);
  const packets = [
    { action: "Bch", brush: "pen" },
    { action: "Cch", color: "#000000" },
    { action: "Bop", option: "size", value: SIZE },
    { action: "Bop", option: "alpha", value: ALPHA },
    { action: "Bop", option: "spacing", value: 0 },
    { action: "Bop", option: "pressure", value: [true, 1] },
    { action: "Bop", option: "pressuretarget", value: "size" },
    { action: "Pd", x: STROKE[0].x, y, p: STROKE[0].p },
    ...STROKE.slice(1).map(s => ({ action: "Pm", x: s.x, y, p: s.p })),
    { action: "Pu", x: STROKE[STROKE.length - 1].x, y }
  ].map(p => ({ command: "BC", from: "painter", time: Date.now(), ...p }));
  await evaluate(`(${JSON.stringify(packets)}).forEach(p => testSocket.emit(p))`);
  await until(() => evaluate(`(() => { const s = room.users.painter.surface;
    return s.penPressed === false && room.board.getContext(0).getImageData(300, ${y}, 1, 1).data[3] > 0; })()`),
    "the painter's stroke on the board", 10000);
  await delay(300);
  const remoteState = await evaluate(`(() => { const s = room.users.painter.surface, b = s.brushHandler.brush;
    return { brush: b.constructor.name, size: b.getOption('size'), alpha: b.getOption('alpha'), pressure: b.getOption('pressure'),
      target: b.getOption('pressuretarget'), isMyself: s.isMyself }; })()`);
  console.log("remote brush: " + JSON.stringify(remoteState));
  const remote = await evaluate(`(${measure})(${y}, ${JSON.stringify(xs)})`);
  report("remote", remote);
  expect(remoteState.brush === "BrushPen" && !remoteState.isMyself, "the remote stroke is drawn by FlockMod's vanilla BrushPen");
  expect(remote.widths[110] > 0 && remote.widths[300] > 0 && remote.widths[110] < 0.6 * remote.widths[300],
    `remote width follows pressure: ${remote.widths[110]}px at p=${STROKE[1].p} < 60% of ${remote.widths[300]}px at p=1`);
  const limit = Math.round(ALPHA * 255) + 12;
  expect(remote.all.count > 0 && remote.all.max <= limit,
    `remote stroke has no darker joins: max alpha ${remote.all.max} <= ${limit}`);

  // Own canvas path (BrushPenModded) and the pen packets we send.
  const own = await evaluate(`(() => {
    const c = room.board.getContext(0); c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    const s = room.myself.surface;
    s.setBrush('pen'); s.setColor('#000000');
    s.setBrushOption('size', ${SIZE}); s.setBrushOption('alpha', ${ALPHA}); s.setBrushOption('spacing', 0);
    s.setBrushOption('pressure', [true, 1]); s.setBrushOption('pressuretarget', 'size');
    testSocket.packets.length = 0;
    const stroke = ${JSON.stringify(STROKE)};
    s.penDown(stroke[0].x, ${y}, stroke[0].p);
    for (const p of stroke.slice(1)) s.penMove(p.x, ${y}, p.p);
    s.penUp(stroke[stroke.length - 1].x, ${y});
    return s.brushHandler.brush.constructor.name;
  })()`);
  await delay(300);
  const local = await evaluate(`(${measure})(${y}, ${JSON.stringify(xs)})`);
  console.log("own canvas brush: " + own);
  report("own", local);
  expect(local.widths[110] > 0 && local.widths[300] > 0 && local.widths[110] < 0.6 * local.widths[300],
    `own width follows pressure: ${local.widths[110]}px at p=${STROKE[1].p} < 60% of ${local.widths[300]}px at p=1`);
  expect(local.all.count > 0 && local.all.max <= limit,
    `own stroke has no darker joins: max alpha ${local.all.max} <= ${limit}`);
  const sent = await until(() => evaluate(`(() => {
    const pens = testSocket.packets.filter(p => p.command === "BC" && (p.action === "Pd" || p.action === "Pm"));
    return pens.length >= ${STROKE.length} && pens.map(p => p.p);
  })()`), "our pen packets", 5000);
  expect(JSON.stringify(sent) === JSON.stringify(STROKE.map(s => s.p)),
    "our own Pd/Pm packets carry the per-point pressure: " + JSON.stringify(sent.slice(0, 6)) + "...");
}

check().catch(error => {
  console.error(error);
  failures.push(error.message);
}).finally(async () => {
  devtools?.close();
  if (browser && browser.exitCode === null && browser.pid) {
    const exited = once(browser, "exit");
    browser.kill();
    await exited;
  }
  server.closeAllConnections();
  server.close();
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    console.warn("Could not remove the temporary test browser profile:", error.message);
  }
  console.log(failures.length ? "FAIL native pressure: " + failures.length + " check(s) failed" : "PASS native pressure renders remote strokes smoothly");
  process.exitCode = failures.length ? 1 : 0;
});
