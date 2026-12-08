// Chromium smoke test against FlockMod's public static assets. All room traffic
// is simulated locally. Run with Node 22+ and Chrome, or set FLOCK_TEST_BROWSER.
const assert = require("node:assert/strict");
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
  ["/test/chatonly.js", extension + "/chatonly.js"],
  ["/test/room-workspace.js", extension + "/room-workspace.js"],
  ["/test/injected.js", extension + "/injected.js"],
  ["/test/workspace.css", extension + "/flockmod.css"]
]);
const pending = new Map();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "flock-browser-"));

function asset(path) {
  if (!pending.has(path)) {
    pending.set(path, fetch("https://flockmod.com" + path, { signal: AbortSignal.timeout(13000) }).then(async r => ({
      status: r.status, type: r.headers.get("content-type") || "application/octet-stream",
      data: Buffer.from(await r.arrayBuffer())
    })));
  }
  return pending.get(path);
}

function mockSockets() {
  // Hidden frames must never take the keyboard from the visible page.
  if (window !== window.top) document.addEventListener("focusin", event => {
    if (window.frameElement && event.target.ownerDocument === document) {
      (window.top.testHiddenFocus ||= []).push(event.target.name || event.target.id || event.target.tagName);
    }
  }, true);
  localStorage.setItem("quickLaunch", "true");
  // The first-run mod server question would cover the page; these tests start as already answered.
  if (!localStorage.getItem("mod_settings")) localStorage.setItem("mod_settings", JSON.stringify({ modAsked: true, serverConnection: false }));
  if (!localStorage.getItem("fmod.session")) {
    localStorage.setItem("fmod.session", '{"username":"Tester","token":null,"rank":"UU"}');
  }
  window.WebSocket = class {
    static OPEN = 1;
    OPEN = 1;
    readyState = 0;
    packets = [];
    // A guest joins as "."; it may be a fresh chat-only frame or the
    // background lobby client taken over by Mirror.
    mirror = new URLSearchParams(location.search).get("flockMirror") === "1";
    constructor(url) {
      window.testSocket = this;
      if (this.mirror) window.parent.testMirrorSocket = this;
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
        setTimeout(() => this.emit({ command: "LOBBY", option: "ROOMS", rooms: ["alpha", "beta", "gamma"].map(name => ({
          name, type: "N", background: "#e6e6e6", size: "SM", password: "", usercount: 1, description: "", users: []
        })) }), 300);
      }
      if (p.command === "LOBBY" && p.option === "RESUME") {
        this.emit({ command: "LOBBY", option: "RESUME", code: "OK", username: p.username, uid: 1, rank: "RU", remembered: true });
      }
      if (p.command === "LOBBY" && p.option === "GETTHUMB") {
        const thumbnail = ["data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII="];
        setTimeout(() => this.emit({ command: "LOBBY", option: "YOURTHUMB", room: p.room,
          thumbnail: p.room === "gamma" ? [] : thumbnail }), p.room === "beta" ? 600 : 350);
      }
      // A signed-in mirror enters under your own name; its frame tells it apart.
      if (p.command === "LOBBY" && p.option === "ENTER" &&
          (p.username === "." || window.frameElement?.getAttribute("data-flock-room-frame") === "mirror")) {
        this.mirror = true;
        window.parent.testMirrorSocket = this;
        (window.parent.testMirrorEnters ||= []).push({ username: p.username, token: p.token ?? null });
      }
      const mirror = this.mirror;
      if (p.command === "LOBBY" && p.option === "ENTER") {
        if (mirror && p.token && window.parent.testRejectDupe) {
          this.emit({ command: "LOBBY", option: "ENTER", code: "ALREADYINROOM" });
          return;
        }
        if (mirror && window.parent.testRejectMirror) {
          this.emit({ command: "LOBBY", option: "ENTER", code: "ROOMFULL" });
          return;
        }
        if (window.parent !== window && window.parent.testRequirePassword && p.room === "beta" && p.roompwd !== "beta-test") {
          this.emit({ command: "LOBBY", option: "ENTER", code: "PWDREQUIRED" });
          return;
        }
        this.roomName = p.room;
        this.username = p.username === "." ? ".2" : mirror && !window.parent.testDupeSameName ? p.username + "_2" : p.username;
        this.emit({
          command: "ENTERED", room: p.room, sessionId: p.room, capacity: 20, description: "",
          hidden: false, size: p.room === "gamma" ? "2L" : "SM", type: "N", numlayers: 1, background: "#eeeeee", lockedlayers: [],
          you: { name: this.username, rank: "UU", muted: false, silenced: false,
            privileges: { chat: true, draw: true, pload: true, sendprivatemessages: true }, tools: Object.fromEntries(["drag", "rotate", "picker", "selection", "pen", "eraser", "text", "line", "rect", "ellipse", "fill", "blend", "pixel", "custom", "blur"].map(t => [t, true])) }
        });
        this.emit({ command: "INTHEROOM", users: [], isquickreconnect: false });
        this.emit({ command: "JOINED", username: "user_" + p.room, rank: "UU" });
        this.emit({ command: "CHATMSG", from: "user_" + p.room, chatname: "public", chattype: "room", message: "Hello from " + p.room });
        if (mirror) {
          this.source = this.roomName === "beta" ? window.parent.testWarmFrame.contentWindow.testSocket : window.parent.testSocket;
          this.source.emit({ command: "JOINED", username: this.username, rank: "UU" });
        }
      }
      const selectionUpload = p.command === "IMG" && p.action === "PARTIAL" && p.ttype === "selection";
      if (mirror && (p.command === "BC" || selectionUpload) && this.source) {
        const echo = { ...p, from: this.username, time: Date.now() };
        const queue = window.parent.testMirrorEchoQueue;
        if (queue) queue.push(echo);
        else this.source.emit(echo);
      }
      // The server asks a broadcasting uploader for each next part, and an
      // uploader draws its own selection from the server's copy.
      if (p.command === "IMG" && p.action === "PARTIAL" && !(mirror && window.parent.testRejectMirrorUpload)) {
        if (!mirror && selectionUpload) this.emit({ ...p, from: this.username, time: Date.now() });
        this.emit({ command: "DIRECT", action: "PARTIALNEXT", targettype: p.targettype, ttype: p.ttype, timestamp: p.timestamp });
      }
      if (p.command === "USERSET" && p.action === "Leave") {
        this.emit({ command: "YOULEFT" });
        if (this.mirror) this.source?.emit({ command: "LEFT", username: this.username });
      }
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
      const mirror = url.searchParams.get("flockMirror") === "1";
      const scripts = ["/draw/js/fm/flockmod.js"];
      scripts.push(mirror ? "/test/chatonly.js" : "/test/mirror-strokes.js", "/test/mirror-images.js");
      scripts.push("/test/room-workspace.js");
      if (!mirror) scripts.push("/test/injected.js");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      const html = (await asset("/draw/")).data.toString("utf8");
      res.end(html.replace("<head>", '<head><script src="/test/socket.js"></script><link rel="stylesheet" href="/test/workspace.css">')
        .replace(/<script[^>]+src="\/draw\/js\/fm\/flockmod[^>]+><\/script>/,
          scripts.map(src => `<script src="${src}"></script>`).join("")));
    } else if (url.pathname.startsWith("/draw/") || url.pathname.startsWith("/favicon")) {
      // Keep ?v=: without it flockmod.com's cache can serve an older copy of the file.
      const { status, type, data } = await asset(url.pathname + url.search);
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

let browser;
let devtools;
async function check() {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const app = "http://127.0.0.1:" + server.address().port + "/draw/";
  browser = spawn(chrome, ["--headless", "--mute-audio", "--no-sandbox", "--disable-gpu", "--disable-software-rasterizer",
    "--disable-background-networking", "--no-first-run", "--remote-debugging-port=0",
    "--autoplay-policy=no-user-gesture-required", "--user-data-dir=" + profile, "about:blank"],
    { windowsHide: true, stdio: "ignore" });
  const browserExit = once(browser, "exit");
  browserExit.catch(() => {});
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
    if (msg.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(msg.params.type)) {
      console.error("Console:", msg.params.args.map(a => a.value || a.description).join(" "));
    }
    if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") console.error("Browser:", msg.params.entry.text, msg.params.entry.url);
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
  await cdp("Log.enable");
  await cdp("Page.enable");
  await cdp("Network.enable");
  await cdp("Network.setBlockedURLs", { urls: ["https://*", "wss://*"] });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const navigation = await cdp("Page.navigate", { url: app });
  assert.equal(navigation.errorText, undefined);
  const pageFor = (index) => index === 0 ? "window" : "document.querySelectorAll('.flock-room-frame')[" + (index - 1) + "].contentWindow";
  // Letting go of a held color picker (Tab) gives the previous tool back.
  async function checkHeldPicker(index, label) {
    const r = `flockRoomWorkspace.rooms[${index}]`;
    const socket = `(${r}.frame ? ${r}.frame.contentWindow : window).testSocket`;
    const sentBefore = await evaluate(`${socket}.packets.length`);
    await evaluate(`flockRoomWorkspace.select(${r})`);
    const point = await evaluate(`(() => { const node = ${r}.client.ui.boardContainer[0], b = node.getBoundingClientRect();
      for (let y = Math.max(60, b.top + 10); y < Math.min(innerHeight - 60, b.bottom - 30); y += 12)
        for (let x = Math.max(10, b.left + 10); x < Math.min(innerWidth - 320, b.right - 60); x += 12)
          if (node.contains(document.elementFromPoint(x, y))) return { x, y };
      return null; })()`);
    const pen = (type, buttons) => cdp('Input.dispatchMouseEvent', { type, ...point, button: buttons || type !== 'mouseMoved' ? 'left' : 'none',
      buttons, clickCount: 1, pointerType: 'pen', force: buttons ? 0.5 : 0 });
    const tab = type => cdp('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    const tool = () => evaluate(`${r}.client.room.myself.surface.getCurrentBrush()`);
    const reset = async autoSwitch => {
      await evaluate(`${r}.client.ui.userPreferences.setGroupOptions('tools', { colorpickerswitch: ${autoSwitch} });
        ${r}.client.ui.sidebar.toolbar.select('eraser'); ${r}.client.ui.sidebar.toolbar.select('pen')`);
      await pen('mouseMoved', 0);
    };
    for (const hold of [20, 450]) {
      await reset(false);
      await tab('rawKeyDown');
      await pen('mousePressed', 1);
      await pen('mouseReleased', 0);
      await delay(hold);
      assert.equal(await tool(), 'picker', label + ': the picker stays while Tab is held');
      await tab('keyUp');
      assert.equal(await tool(), 'pen', `${label}: letting go of Tab returns the pen (${hold}ms)`);
    }
    await reset(false);
    await tab('rawKeyDown');
    await pen('mousePressed', 1);
    await tab('keyUp');
    await pen('mouseReleased', 0);
    assert.equal(await tool(), 'pen', label + ': Tab let go mid-pick returns the pen after the pick');
    await reset(false);
    await tab('rawKeyDown');
    await tab('keyUp');
    assert.equal(await tool(), 'picker', label + ': a tap with no pick still selects the picker');
    await reset(true);
    await tab('rawKeyDown');
    await pen('mousePressed', 1);
    await pen('mouseReleased', 0);
    await delay(450);
    await tab('keyUp');
    assert.equal(await tool(), 'pen', label + ': with auto switch on, letting go does not return to the picker');
    await reset(false);
    await delay(400);
    await evaluate(`${socket}.packets.length = ${sentBefore}`);
  }
  // An open chat leaves the board, toolbar, shortcuts and wheel usable.
  async function checkChatLeavesBoardUsable(index, label) {
    const r = `flockRoomWorkspace.rooms[${index}]`;
    // Later checks count this room's packets, so drop the ones these clicks send.
    const socket = `(${r}.frame ? ${r}.frame.contentWindow : window).testSocket`;
    const sentBefore = await evaluate(`${socket}.packets.length`);
    await evaluate(`flockRoomWorkspace.select(${r}); ${r}.client.ui.sidebar.toolbar.select('pen');
      ${r}.client.ui.chatDialog.show(); ${r}.client.ui.chatDialog.formHolder.stop(true, true)`);
    const state = () => evaluate(`(() => { const ui = ${r}.client.ui, chat = ui.chatDialog;
      return { open: chat.active, holds: ui.dialogHandler.activeDialog === chat, count: ui.dialogHandler.openedDialogs,
        typing: chat.form[0].contains(document.activeElement), tool: ${r}.client.room.myself.surface.getCurrentBrush() }; })()`);
    const click = async point => {
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    };
    const inputPoint = () => evaluate(`(() => { const b = ${r}.client.ui.chatDialog.content.find('input[name="text"]')[0].getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    let boardPoint;
    await until(async () => {
      boardPoint = await evaluate(`(() => {
        const ui = ${r}.client.ui, node = ui.boardContainer[0], box = ui.chatDialog.form[0].getBoundingClientRect(), b = node.getBoundingClientRect();
        for (let y = Math.max(60, b.top + 10); y < Math.min(innerHeight - 60, b.bottom - 20); y += 12)
          for (let x = Math.max(10, b.left + 10); x < Math.min(innerWidth - 320, b.right - 40); x += 12)
            if (!(x > box.left - 40 && x < box.right + 10 && y > box.top - 30 && y < box.bottom + 10) &&
                node.contains(document.elementFromPoint(x, y))) return { x, y };
        return null;
      })()`);
      return Boolean(boardPoint);
    }, label + ': the board is clickable beside the open chat', 5000);
    await click(await inputPoint());
    assert.equal((await state()).holds, true, label + ': chat takes the keyboard while you use it');
    await click(boardPoint);
    assert.deepEqual(await state(), { open: true, holds: false, count: 0, typing: false, tool: 'pen' }, label + ': pressing the board lets go of chat');
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'e', code: 'KeyE', windowsVirtualKeyCode: 69 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'e', code: 'KeyE', windowsVirtualKeyCode: 69 });
    assert.equal((await state()).tool, 'eraser', label + ': shortcuts work with chat open');
    await click(await inputPoint());
    assert.deepEqual(await state(), { open: true, holds: true, count: 1, typing: true, tool: 'eraser' }, label + ': clicking chat types again');
    await click(boardPoint);
    await evaluate(`${r}.client.ui.dialogHandler.toggleDialog('chat'); ${r}.client.ui.chatDialog.formHolder.stop(true, true)`);
    assert.deepEqual(await state(), { open: false, holds: false, count: 0, typing: false, tool: 'eraser' }, label + ': the chat button still closes it');
    const escape = async () => {
      await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await evaluate(`${r}.client.ui.chatDialog.formHolder.stop(true, true)`);
    };
    await evaluate(`${r}.client.ui.chatDialog.show(); ${r}.client.ui.chatDialog.formHolder.stop(true, true)`);
    await click(await inputPoint());
    assert.equal((await state()).typing, true, label + ': typing in chat before Esc');
    await escape();
    assert.deepEqual(await state(), { open: false, holds: false, count: 0, typing: false, tool: 'eraser' }, label + ': Esc in the chat box closes chat');
    await evaluate(`${r}.client.ui.chatDialog.show(); ${r}.client.ui.chatDialog.formHolder.stop(true, true)`);
    await click(boardPoint);
    assert.equal((await state()).open, true, label + ': chat open with the board pressed');
    await escape();
    assert.deepEqual(await state(), { open: false, holds: false, count: 0, typing: false, tool: 'eraser' }, label + ': Esc closes chat when the board has focus');
    // With the @ list showing, the first Esc only hides the list, and it stays hidden after keyup.
    await evaluate(`${r}.client.ui.chatDialog.show(); ${r}.client.ui.chatDialog.formHolder.stop(true, true)`);
    await click(await inputPoint());
    // The list hides itself soon after the box loses focus, so show it and press Esc in one step.
    const tagEsc = await evaluate(`(() => { const chat = ${r}.client.ui.chatDialog, input = chat.content.find('input[name="text"]');
      input.val('@')[0].setSelectionRange(1, 1); chat.showUserTag('');
      const shown = chat.userTag.isVisible();
      const key = type => input[0].dispatchEvent(new input[0].ownerDocument.defaultView.KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      key('keydown'); key('keyup');
      return { shown, open: chat.active, tag: chat.userTag.isVisible() }; })()`);
    if (!tagEsc.shown) console.log(label + ': no @ list to test Esc on, skipped');
    if (tagEsc.shown) assert.deepEqual(tagEsc, { shown: true, open: true, tag: false }, label + ': Esc first hides the @ list, which stays hidden after keyup');
    await escape();
    assert.equal((await state()).open, false, label + ': the next Esc closes chat');
    await evaluate(`${r}.client.ui.chatDialog.content.find('input[name="text"]').val('')`);
    await evaluate(`${r}.client.ui.sidebar.toolbar.select('pen')`);
    await delay(400);
    await evaluate(`${socket}.packets.length = ${sentBefore}`);
  }
  // Add room and Mirror sit left of FlockMod's own topbar buttons, so those
  // never move; Leave keeps its space even while hidden.
  async function checkAddBesideLeave(label) {
    const result = await evaluate(`(() => {
      const add = document.querySelector('.flock-room-entry');
      const config = document.querySelector('#topbar [name=configButton]');
      const leave = document.querySelector('#topbar [name=leaveButton]');
      if (!add || !config || !leave) return null;
      const addItem = add.closest('li'), mirrorItem = document.querySelector('.flock-mirror-entry').closest('li');
      const items = [...addItem.parentNode.children];
      const a = add.getBoundingClientRect(), b = config.getBoundingClientRect(), l = leave.closest('li').getBoundingClientRect();
      return { visible: !add.hidden && a.width > 0 && a.height > 0 && b.width > 0,
        order: items.indexOf(addItem) < items.indexOf(config.closest('li')) && items.indexOf(mirrorItem) < items.indexOf(config.closest('li')),
        sameRow: a.top < b.bottom && b.top < a.bottom, leftOf: a.right <= b.left,
        leave: flockRoomWorkspace.multi ? getComputedStyle(leave.closest('li')).visibility === 'hidden' && l.width > 0 : getComputedStyle(leave.closest('li')).visibility === 'visible' };
    })()`);
    assert.ok(result?.visible && result.order && result.sameRow && result.leftOf && result.leave,
      label + ': Add room and Mirror sit left of the FlockMod buttons: ' + JSON.stringify(result));
  }
  async function join(name, index) {
    const page = pageFor(index);
    try {
      await until(() => evaluate(`!!${page}.UI?.loginDialog?.active`), "room picker " + name, 22000);
    } catch (error) {
      console.log(await evaluate(`({ url: location.href, body: document.body?.innerText.slice(0, 350),
        ui: Boolean(window.UI), dialog: Boolean(window.UI?.loginDialog), room: window.room?.name, sock: window.testSocket?.packets })`));
      throw error;
    }
    await evaluate(`(() => {
      const w = ${page};
      w.document.querySelector('#loginRoom').value = '${name}';
      w.document.querySelector('a[name="loginbutton"]').click();
    })()`);
    await until(() => evaluate(`flockRoomWorkspace.rooms.some(s => s.name === '${name}')`), "joining " + name);
  }
  await join("alpha", 0);
  assert.equal(await evaluate(`(() => {
    const entry = document.querySelector('.flock-mirror-entry');
    return entry?.getBoundingClientRect().width > 0 && Boolean(UI.selectionToolbar.toolbar[0].querySelector('a[name=mirror]'));
  })()`), true, 'Mirror is available with only the primary room open');
  await until(() => evaluate("!document.querySelector('.splashScreen')?.getBoundingClientRect().width"), "splash screen gone", 10000);
  await checkChatLeavesBoardUsable(0, 'one room');
  await checkHeldPicker(0, 'one room');
  // Pen pressure goes out per point: FlockMod 13.5.12 puts it on each Pd/Pm packet.
  {
    const point = await evaluate(`(() => { const node = flockRoomWorkspace.rooms[0].client.ui.boardContainer[0], b = node.getBoundingClientRect();
      for (let y = Math.max(60, b.top + 10); y < Math.min(innerHeight - 60, b.bottom - 60); y += 12)
        for (let x = Math.max(10, b.left + 10); x < Math.min(innerWidth - 320, b.right - 60); x += 12)
          if (node.contains(document.elementFromPoint(x, y))) return { x, y };
      return null; })()`);
    const sentBefore = await evaluate("testSocket.packets.length");
    const pen = (type, dx, force, buttons) => cdp('Input.dispatchMouseEvent', { type, x: point.x + dx, y: point.y,
      button: buttons || type !== 'mouseMoved' ? 'left' : 'none', buttons, clickCount: 1, pointerType: 'pen', force });
    await pen('mousePressed', 0, 0.5, 1);
    for (const [i, force] of [0.26, 0.34, 0.58, 0.9].entries()) await pen('mouseMoved', 6 * (i + 1), force, 1);
    await pen('mouseReleased', 24, 0, 0);
    await delay(400);
    const pressures = await evaluate(`testSocket.packets.slice(${sentBefore})
      .filter(p => p.command === 'BC' && (p.action === 'Pd' || p.action === 'Pm')).map(p => p.action + ':' + p.p)`);
    assert.deepEqual(pressures, ['Pd:0.5', 'Pm:0.26', 'Pm:0.34', 'Pm:0.58', 'Pm:0.9'], 'each pen packet carries its own pressure');
    await evaluate(`testSocket.packets.length = ${sentBefore}`);

    // Single mouse clicks leave dots, and an eraser keeps erasing while pressure changes.
    // Layer 0 and upper layers composite the eraser differently; this room has only layer 0.
    const alphaAt = dx => evaluate(`(() => { const p = room.board.getContext(0), at = UI.screenToBoard(${point.x + dx}, ${point.y});
      return Array.from(p.getImageData(Math.floor(at.x), Math.floor(at.y), 1, 1).data); })()`);
    const click = async dx => {
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x + dx, y: point.y });
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x + dx, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x + dx, y: point.y, button: 'left', clickCount: 1 });
    };
    await evaluate(`(() => { const p = room.board.getContext(0); p.clearRect(0, 0, p.canvas.width, p.canvas.height);
      room.myself.surface.setColor('#000000'); room.myself.surface.setBrushOption('size', 10); })()`);
    const blank = await alphaAt(40);
    await click(40);
    assert.notDeepEqual(await alphaAt(40), blank, 'a single pen click leaves a dot');

    await evaluate(`(() => { const p = room.board.getContext(0); p.fillStyle = '#000000'; p.fillRect(0, 0, p.canvas.width, p.canvas.height);
      room.myself.surface.setBrush('eraser'); })()`);
    await evaluate("room.myself.surface.setBrushOption('size', 10)");
    const filled = await alphaAt(40);
    await click(40);
    assert.notDeepEqual(await alphaAt(40), filled, 'a single eraser click erases a dot');

    await pen('mousePressed', 0, 0.5, 1);
    for (let i = 1; i <= 8; i++) await pen('mouseMoved', 3 * i, 0.4 + 0.05 * i, 1);
    // Per-point pressure keeps a layer 0 eraser stroke on the slate until pen up, so the preview counts.
    const slateAt = dx => evaluate(`(() => { const s = room.myself.surface.brushHandler.brush.contextSlate, at = UI.screenToBoard(${point.x + dx}, ${point.y});
      return s ? s.getImageData(Math.floor(at.x), Math.floor(at.y), 1, 1).data[3] : 0; })()`);
    const during = [[await alphaAt(6), await slateAt(6)], [await alphaAt(15), await slateAt(15)]];
    await pen('mouseReleased', 24, 0, 0);
    for (const [pixel, slate] of during) assert.ok(slate > 0 || JSON.stringify(pixel) !== JSON.stringify(filled), 'eraser previews or erases while pressure changes');
    for (const dx of [3, 9, 15, 21]) assert.notDeepEqual(await alphaAt(dx), filled, 'eraser stroke survives pressure changes at ' + dx);
    await delay(400);
    await evaluate(`testSocket.packets.length = ${sentBefore}`);
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'b', code: 'KeyB', windowsVirtualKeyCode: 66 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'b', code: 'KeyB', windowsVirtualKeyCode: 66 });
  }
  await until(() => evaluate("!!document.querySelector('.flock-room-frame')?.contentWindow.testSocket"), "background lobby client");
  await evaluate("window.testWarmFrame = document.querySelector('.flock-room-frame')");
  await until(() => evaluate("testWarmFrame.contentWindow.testSocket.packets.some(p => p.command === 'LOBBY' && p.option === 'ROOMS')"), "background lobby request");
  assert.equal(await evaluate("testWarmFrame.contentWindow.testSocket.packets.some(p => p.command === 'LOBBY' && p.option === 'ENTER')"), false, 'warming the lobby must not join a room');
  await evaluate("window.testDeadSocket = testWarmFrame.contentWindow.testSocket; testDeadSocket.close()");
  await until(() => evaluate(`Array.from(document.querySelectorAll('.flock-room-frame')).some(f => {
    const socket = f.contentWindow.testSocket;
    return socket && socket !== testDeadSocket && socket.readyState === 1 &&
      socket.packets.some(p => p.command === 'LOBBY' && p.option === 'ROOMS');
  })`), "lobby recovery after disconnect");
  await evaluate("window.testWarmFrame = Array.from(document.querySelectorAll('.flock-room-frame')).find(f => f.contentWindow.testSocket && f.contentWindow.testSocket !== testDeadSocket)");
  assert.equal(await evaluate("testWarmFrame.contentWindow.testSocket.packets.some(p => p.command === 'LOBBY' && p.option === 'ENTER')"), false, 'recovery must not join a room');
  assert.equal(await evaluate(`(() => {
    testWarmFrame.contentWindow.document.querySelector('#loginRoom').focus();
    return document.activeElement === testWarmFrame;
  })()`), false, 'the background lobby client must not take keyboard focus');
  await evaluate("document.querySelector('.flock-room-entry').click()");
  assert.equal(await evaluate(`(() => {
    const panel = document.querySelector('.flock-room-dropdown');
    return !panel.hidden;
  })()`), true, 'room list should open');
  // A second press on Add room closes the list, and the button stays usable.
  await evaluate("document.querySelector('.flock-room-entry').click()");
  assert.deepEqual(await evaluate("({ hidden: document.querySelector('.flock-room-dropdown').hidden, disabled: flockRoomWorkspace.add.disabled, picker: flockRoomWorkspace.picker })"),
    { hidden: true, disabled: false, picker: null }, 'Add room pressed again closes the room list');
  await evaluate("document.querySelector('.flock-room-entry').click()");
  assert.equal(await evaluate("!document.querySelector('.flock-room-dropdown').hidden && !flockRoomWorkspace.add.disabled"), true, 'Add room opens the list again');
  await until(() => evaluate("!!document.querySelector('.flock-room-dropdown:not([hidden]) .flock-room-choice')"), "room dropdown choices");
  const pickerBounds = await evaluate(`(() => {
    const panel = document.querySelector('.flock-room-dropdown');
    const button = document.querySelector('.flock-room-entry');
    const a = button.getBoundingClientRect(), b = panel.getBoundingClientRect();
    return { isParentDom: panel.ownerDocument === document && !panel.querySelector('iframe'),
      belowButton: b.top >= a.bottom - 2 && b.top <= a.bottom + 12,
      horizontallyAnchored: b.left <= a.right && b.right >= a.left,
      choices: Array.from(panel.querySelectorAll('.flock-room-choice'), n => n.textContent) };
  })()`);
  assert.equal(pickerBounds.isParentDom && pickerBounds.belowButton && pickerBounds.horizontallyAnchored, true, JSON.stringify(pickerBounds));
  assert.equal(['alpha', 'beta', 'gamma'].every(name => pickerBounds.choices.some(choice => choice.includes(name))), true);
  // A late response for the old selection must not replace the new room's state.
  await evaluate("Array.from(document.querySelectorAll('.flock-room-choice')).find(n => n.textContent.includes('beta')).click()");
  assert.equal(await evaluate("/load/i.test(document.querySelector('.flock-room-preview-status')?.textContent || '')"), true, 'room preview should show loading');
  await evaluate("Array.from(document.querySelectorAll('.flock-room-choice')).find(n => n.textContent.includes('gamma')).click()");
  await until(() => evaluate("/unavailable|no preview|could not|unable|failed|didn.t load/i.test(document.querySelector('.flock-room-preview-status')?.textContent || '')"), "unavailable gamma preview", 4000);
  await delay(450);
  assert.equal(await evaluate("document.querySelectorAll('.flock-room-preview-images img').length"), 0, 'stale beta preview must not replace gamma');
  await evaluate("Array.from(document.querySelectorAll('.flock-room-choice')).find(n => n.textContent.includes('beta')).click()");
  await until(() => evaluate("!!document.querySelector('.flock-room-preview-images img')"), "beta room preview", 4000);
  assert.equal(await evaluate(`(() => {
    const panel = document.querySelector('.flock-room-dropdown');
    const image = panel.querySelector('.flock-room-preview-images img');
    return image?.getAttribute('src')?.startsWith('data:image/png;') && panel.textContent.includes('beta');
  })()`), true, 'the selected room preview should be shown');
  await until(() => evaluate("!flockRoomWorkspace.joinButton.disabled"), "refreshed room list before joining beta");
  await evaluate("window.testRequirePassword = true; document.querySelector('.flock-room-dropdown button[name=join]').click()");
  await until(() => evaluate("!document.querySelector('.flock-room-password').hidden"), "password prompt in dropdown", 4000);
  assert.equal(await evaluate("!flockRoomWorkspace.status.classList.contains('flock-room-loading') && !flockRoomWorkspace.joinButton.disabled"), true, 'failed join should stop loading and allow retry');
  await evaluate("window.testRequirePassword = false");
  await evaluate("document.querySelector('.flock-room-dropdown button[name=cancel]').click()");
  assert.equal(await evaluate("room.connected && testWarmFrame.isConnected && document.querySelector('.flock-room-dropdown').hidden"), true, 'cancel should keep the lobby client warm');
  await evaluate("document.querySelector('.flock-room-entry').click()");
  await until(() => evaluate("!!Array.from(document.querySelectorAll('.flock-room-choice')).find(n => n.textContent.includes('beta'))"), "room dropdown for beta");
  assert.equal(await evaluate("flockRoomWorkspace.picker.frame === testWarmFrame"), true, 'reopening must reuse the warm client');
  await until(() => evaluate("!flockRoomWorkspace.joinButton.disabled"), "refreshed room list on reopen");
  await evaluate("window.testRequirePassword = true; Array.from(document.querySelectorAll('.flock-room-choice')).find(n => n.textContent.includes('beta')).click(); document.querySelector('.flock-room-dropdown button[name=join]').click()");
  await until(() => evaluate("!document.querySelector('.flock-room-password').hidden"), "password prompt after reopening", 4000);
  await evaluate("document.querySelector('.flock-room-password').value = 'beta-test'; document.querySelector('.flock-room-dropdown button[name=join]').click()");
  await until(() => evaluate("flockRoomWorkspace.rooms.some(s => s.name === 'beta')"), "joining beta");
  await evaluate("window.testRequirePassword = false");
  await checkAddBesideLeave('two rooms');
  await until(() => evaluate("Array.from(document.querySelectorAll('.flock-room-frame')).some(f => f !== testWarmFrame && f.contentWindow.testSocket)"), "replacement lobby client");
  assert.equal(await evaluate("flockRoomWorkspace.rooms.find(s => s.name === 'beta').frame === testWarmFrame"), true, 'joining must use the warm client');
  assert.equal(await evaluate(`(() => {
    const packets = testWarmFrame.contentWindow.testSocket.packets;
    const resume = packets.findIndex(p => p.command === 'LOBBY' && p.option === 'RESUME');
    const enter = packets.findIndex(p => p.command === 'LOBBY' && p.option === 'ENTER');
    // The test account here has no token, so there may be no RESUME at all.
    return enter >= 0 && (resume < 0 || resume < enter);
  })()`), true, 'Add room signs the background client in before it joins, if signed in');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.flock-room-frame')).filter(f => f !== testWarmFrame).every(f => !f.contentWindow.testSocket.packets.some(p => p.command === 'LOBBY' && p.option === 'ENTER'))"), true, 'replacement client must stay in the lobby');
  // A lobby list response can arrive after the user joins. It must not leave the room.
  await evaluate("testWarmFrame.contentWindow.testSocket.emit({command:'LOBBY', option:'ROOMS', rooms:[]})");
  await delay(500);
  assert.equal(await evaluate("flockRoomWorkspace.rooms.some(s => s.name === 'beta' && s.connected)"), true, 'a late lobby response must not remove the joined room');
  assert.equal(await evaluate("flockRoomWorkspace.roomLimit"), 8, 'default room limit');
  await evaluate("flockRoomWorkspace.roomLimit = 3");
  await evaluate("flockRoomWorkspace.rooms[0].client.ui.moveBoard(320, 210)");
  await evaluate("flockRoomWorkspace.add.click()");
  await until(() => evaluate("!!document.querySelector('.flock-room-dropdown:not([hidden]) .flock-room-choice')"), "room dropdown for gamma");
  await until(() => evaluate("!flockRoomWorkspace.joinButton.disabled"), "refreshed room list before joining gamma");
  await evaluate("Array.from(document.querySelectorAll('.flock-room-choice')).find(n => n.textContent.includes('gamma')).click(); document.querySelector('.flock-room-dropdown button[name=join]').click()");
  await until(() => evaluate("flockRoomWorkspace.rooms.some(s => s.name === 'gamma')"), "joining gamma");
  await delay(2000);
  await checkAddBesideLeave('three rooms');
  const geometry = await evaluate(`flockRoomWorkspace.rooms.map((slot) => {
    const w = slot.frame?.contentWindow || window;
    const b = slot.client.ui.boardContainer[0].getBoundingClientRect();
    const d = flockRoomWorkspace.primary.client.ui.drawingArea[0].getBoundingClientRect();
    const chat = w.UI.chatDialog.content.find('input[name="text"]')[0].getBoundingClientRect();
    return { name: slot.name, rect: b.toJSON(), draw: d.toJSON(), chat: chat.toJSON(),
      actualBoardInSharedArea: slot.client.ui.boardContainer[0].parentElement === flockRoomWorkspace.primary.client.ui.drawingArea[0],
      actualBoardInParent: slot.client.ui.boardContainer[0].ownerDocument === document,
      boardStyle: slot.client.ui.boardContainer[0].getAttribute('style'),
      boardDisplay: getComputedStyle(slot.client.ui.boardContainer[0]).display,
      boardVisibility: getComputedStyle(slot.client.ui.boardContainer[0]).visibility,
      users: Object.keys(w.room.users), messages: slot.client.chat.content.find('#chatMessages')[0].innerText };
  })`);
  assert.deepEqual(geometry.map(slot => slot.users), [["user_alpha"], ["user_beta"], ["user_gamma"]]);
  assert.equal(geometry.every(slot => slot.messages.includes("Hello from " + slot.name)), true);
  assert.equal(geometry.every(slot => slot.actualBoardInSharedArea && slot.actualBoardInParent && slot.rect.width > 0 && slot.rect.height > 0), true, JSON.stringify(geometry));
  assert.equal(new Set(geometry.map(slot => slot.draw.left + ',' + slot.draw.top + ',' + slot.draw.width + ',' + slot.draw.height)).size, 1);
  assert.equal(new Set(geometry.map(slot => slot.rect.left + ',' + slot.rect.top)).size, geometry.length, JSON.stringify(geometry.map(s => ({ name: s.name, rect: s.rect }))));
  for (let i = 0; i < geometry.length; i++) for (let j = i + 1; j < geometry.length; j++) {
    const a = geometry[i].rect, b = geometry[j].rect;
    assert.ok(a.right <= b.left || b.right <= a.left ||
      a.bottom <= b.top || b.bottom <= a.top,
      'boards and their title bars must have a gap after joining at a different size and pan: ' + JSON.stringify({a, b, state: await evaluate("({plane: flockRoomWorkspace.plane, rooms: flockRoomWorkspace.rooms.map(s => ({name: s.name, world: s.world, waiting: s.awaitingPlacement}))})")}));
  }
  assert.equal(await evaluate("flockRoomWorkspace.rooms.length"), 3);
  await checkHeldPicker(1, 'several rooms');
  await checkChatLeavesBoardUsable(1, 'several rooms');
  await checkChatLeavesBoardUsable(0, 'several rooms, first room');
  // Esc meant for the open Mirror panel closes only the panel; the next one closes chat.
  {
    const chatState = () => evaluate(`(() => { const w = flockRoomWorkspace; return { chat: w.active.client.chat.active, mirror: !w.mirror.menu.hidden }; })()`);
    await evaluate(`(() => { const w = flockRoomWorkspace, chat = w.active.client.chat; chat.show(); chat.formHolder.stop(true, true);
      w.active.client.ui.dialogHandler.activeDialog = null; w.mirror.show(true); w.mirror.button.focus(); })()`);
    assert.deepEqual(await chatState(), { chat: true, mirror: true }, 'chat and the Mirror panel open');
    const esc = async () => {
      await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await evaluate("flockRoomWorkspace.active.client.chat.formHolder.stop(true, true)");
    };
    await esc();
    assert.deepEqual(await chatState(), { chat: true, mirror: false }, 'Esc closes the Mirror panel, not chat');
    await esc();
    assert.deepEqual(await chatState(), { chat: false, mirror: false }, 'the next Esc closes chat');
    // A chat holding the keyboard in one room still closes on Esc after hovering made another room active.
    const held = await evaluate(`(() => { const w = flockRoomWorkspace, owner = w.rooms[0], chat = owner.client.chat;
      w.select(owner); chat.show(); chat.formHolder.stop(true, true); owner.client.ui.dialogHandler.activateDialog(chat);
      w.select(w.rooms[1], true); document.activeElement?.blur();
      return { open: chat.active, holds: owner.client.ui.dialogHandler.activeDialog === chat, otherActive: w.active === w.rooms[1] }; })()`);
    assert.deepEqual(held, { open: true, holds: true, otherActive: true }, 'chat held in the first room while the second is active');
    await esc();
    await evaluate("flockRoomWorkspace.rooms[0].client.chat.formHolder.stop(true, true)");
    assert.equal(await evaluate("flockRoomWorkspace.rooms[0].client.chat.active"), false, 'Esc closes a chat held in a room that is not active');
  }
  // Resizing chat keeps following the pointer over another room board, even
  // after the pointer made that room the active one.
  {
    await evaluate(`(() => { const w = flockRoomWorkspace, chat = w.rooms[0].client.ui.chatDialog;
      w.select(w.rooms[0]); chat.show(); chat.formHolder.stop(true, true); w.select(w.rooms[1], true);
      const board = w.rooms[1].client.ui.boardContainer[0];
      window.testBoardStyle = board.getAttribute("style"); })()`);
    await delay(500);
    const share = await evaluate(`(() => { const c = flockRoomWorkspace.rooms[0].client.ui.chatDialog, w = n => c.content.find(n)[0].getBoundingClientRect();
      return { side: w(".sidebar").width, area: w(".dynamicDialogArea").width, sameRow: Math.abs(w(".sidebar").top - w(".dynamicDialogArea").top) < 2 }; })()`);
    assert.ok(share.sameRow && share.side < (share.side + share.area) * 0.13 && share.side >= 80, "chat channel list is half width: " + JSON.stringify(share));
    if (process.env.FLOCK_SHOTS) fs.writeFileSync(path.join(process.env.FLOCK_SHOTS, "chat.png"), Buffer.from((await cdp("Page.captureScreenshot", {})).data, "base64"));
    const from = await evaluate(`(() => { const b = flockRoomWorkspace.rooms[0].client.ui.chatDialog.form.find(".sbBottomRight")[0].getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    const box = () => evaluate(`(() => { const b = flockRoomWorkspace.rooms[0].client.ui.chatDialog.form[0].getBoundingClientRect(); return [b.width, b.height]; })()`);
    const before = await box();
    const to = { x: from.x - 150, y: from.y - 100 };
    await evaluate(`(() => { const board = flockRoomWorkspace.rooms[1].client.ui.boardContainer[0], b = board.getBoundingClientRect();
      board.style.left = parseFloat(board.style.left || 0) + ${to.x} - (b.left + b.width / 2) + "px";
      board.style.top = parseFloat(board.style.top || 0) + ${to.y} - (b.top + b.height / 2) + "px"; })()`);
    const mouse = (type, point, buttons) => cdp("Input.dispatchMouseEvent", { type, ...point, button: "left", buttons, clickCount: 1 });
    await mouse("mouseMoved", from, 0);
    await mouse("mousePressed", from, 1);
    for (let i = 1; i <= 5; i++) await mouse("mouseMoved", { x: from.x - 30 * i, y: from.y - 20 * i }, 1);
    assert.equal(await evaluate(`flockRoomWorkspace.rooms[1].client.ui.boardContainer[0].contains(document.elementFromPoint(${to.x}, ${to.y}))`), true, "the resize ends over the other board");
    await mouse("mouseReleased", to, 0);
    await delay(400);
    const after = await box();
    assert.ok(Math.abs(before[0] - after[0] - 150) < 6 && Math.abs(before[1] - after[1] - 100) < 6, "chat resizes over another room board: " + JSON.stringify({ before, after }));
    assert.equal(await evaluate("flockRoomWorkspace.rooms[0].client.ui.chatDialog.resizing"), false);
    await evaluate(`(() => { const w = flockRoomWorkspace, ui = w.rooms[0].client.ui;
      ui.chatDialog.hide(); ui.chatDialog.formHolder.stop(true, true);
      w.rooms[1].client.ui.boardContainer[0].setAttribute("style", window.testBoardStyle); w.rooms[1].client.ui.updateViewLimits(); })()`);
  }
  
  // A room's close button never shows over the dropdowns or FlockMod's menus.
  const layering = await evaluate(`(() => {
    const w = flockRoomWorkspace;
    const board = w.rooms[1].board, close = w.rooms[1].close;
    const saved = board.getAttribute('style');
    const menu = document.querySelector('.contentScreen nav .dropdown-menu');
    const result = {};
    for (const [name, node] of [['add', w.dropdown], ['mirror', w.mirror.menu], ['topbar', menu]]) {
      const before = { hidden: node.hidden, style: node.getAttribute('style') };
      node.hidden = false;
      Object.assign(node.style, { display: 'block', position: 'fixed', left: '300px', top: '200px', right: 'auto', width: '220px', height: '160px' });
      const area = w.boards.getBoundingClientRect();
      const aim = () => {
        const r = close.getBoundingClientRect();
        board.style.left = (parseFloat(board.style.left) + 400 - (r.left + r.width / 2)) + 'px';
        board.style.top = (parseFloat(board.style.top) + 270 - (r.top + r.height / 2)) + 'px';
      };
      aim();
      const over = node.contains(document.elementFromPoint(400, 270));
      node.style.display = 'none';
      const under = document.elementFromPoint(400, 270) === close;
      result[name] = { over, under };
      node.hidden = before.hidden;
      if (before.style === null) node.removeAttribute('style'); else node.setAttribute('style', before.style);
      board.setAttribute('style', saved);
    }
    return result;
  })()`);
  const layered = { over: true, under: true };
  assert.deepEqual(layering, { add: layered, mirror: layered, topbar: layered }, 'room titles sit below every menu');
  assert.equal(await evaluate("flockRoomWorkspace.add.disabled"), true, 'Add room is disabled at the limit');
  assert.equal(await evaluate("flockRoomWorkspace.warm"), null, 'no spare connection is opened at the limit');
  assert.equal(await evaluate("document.querySelectorAll('.flock-room-picker-frame').length"), 0);
  await evaluate("flockRoomWorkspace.openPicker()");
  assert.equal(await evaluate("flockRoomWorkspace.picker"), null, 'the picker cannot open at the limit');
  await evaluate("flockRoomWorkspace.roomInput.value = 'delta'; flockRoomWorkspace.joinPickerRoom()");
  assert.equal(await evaluate("flockRoomWorkspace.rooms.length"), 3, 'joining past the limit is refused');
  const packing = await evaluate(`(() => {
    const boxes = flockRoomWorkspace.rooms.map(s => ({x:s.world.x, y:s.world.y, width:s.client.room.board.canvasWidth, height:s.client.room.board.canvasHeight}));
    return boxes.map((a, i) => Math.min(...boxes.filter((_, j) => j !== i).map(b => {
      const dx = Math.max(0, b.x - a.x - a.width, a.x - b.x - b.width);
      const dy = Math.max(0, b.y - a.y - a.height, a.y - b.y - b.height);
      return Math.hypot(dx, dy);
    })));
  })()`);
  assert.ok(packing.every(gap => gap <= 120), 'each mixed-size board should have a nearby neighbor: ' + JSON.stringify(packing));
  const arrangement = await evaluate(`(() => {
    const boxes = flockRoomWorkspace.rooms.map(s => ({x:s.world.x, y:s.world.y, width:s.client.room.board.canvasWidth, height:s.client.room.board.canvasHeight}));
    const left = Math.min(...boxes.map(b => b.x)), top = Math.min(...boxes.map(b => b.y));
    const right = Math.max(...boxes.map(b => b.x + b.width)), bottom = Math.max(...boxes.map(b => b.y + b.height));
    return { xs: new Set(boxes.map(b => b.x)).size, ys: new Set(boxes.map(b => b.y)).size,
      occupied: boxes.reduce((sum, b) => sum + b.width * b.height, 0), bounds: (right - left) * (bottom - top), boxes };
  })()`);
  assert.ok(arrangement.xs > 1 && arrangement.ys > 1 && arrangement.bounds <= arrangement.occupied * 2,
    'three mixed-size boards should form a compact two-dimensional arrangement: ' + JSON.stringify(arrangement));
  const zoomedOut = await evaluate(`(() => {
    const workspace = flockRoomWorkspace;
    workspace.rooms[0].client.room.board.changeScale(0.05);
    workspace.layout();
    return workspace.rooms.map(s => ({
      board: s.client.ui.boardContainer[0].getBoundingClientRect().toJSON(),
      title: s.board.getBoundingClientRect().toJSON()
    }));
  })()`);
  assert.ok(zoomedOut.some((r, i) => zoomedOut.some((other, j) => i !== j && r.board.top > other.board.bottom)),
    'the oversized room must exercise vertical placement');
  for (let i = 0; i < zoomedOut.length; i++) for (let j = 0; j < zoomedOut.length; j++) {
    if (i === j) continue;
    const title = zoomedOut[i].title, board = zoomedOut[j].board;
    assert.ok(title.right <= board.left || board.right <= title.left ||
      title.bottom <= board.top || board.bottom <= title.top,
      'titles must clear other boards at the minimum fit scale: ' + JSON.stringify({title, board}));
  }
  const minimumZoom = await evaluate(`(() => {
    const client = flockRoomWorkspace.active.client;
    const area = client.drawingArea.getBoundingClientRect();
    for (let i = 0; i < 30; i++) client.ui.zoomToScreenPoint(area.left + area.width / 2, area.top + area.height / 2, 'zoomOut');
    return client.room.board.scale;
  })()`);
  assert.ok(minimumZoom < 0.25, 'interactive zoom must go below the old 0.25 minimum: ' + minimumZoom);
  await evaluate("flockRoomWorkspace.fitPlane()");
  await delay(300);
  const syncOverlay = await evaluate(`(() => {
    const alpha = flockRoomWorkspace.rooms.find(s => s.name === 'alpha');
    const beta = flockRoomWorkspace.rooms.find(s => s.name === 'beta');
    const ui = beta.client.ui;
    beta.client.$(ui).triggerHandler(beta.client.$.Event('firstSyncStarted', { username: 'peer', roomsession: beta.client.room.session }));
    const overlay = ui.loadingScreen.container[0];
    const board = ui.boardContainer[0];
    const a = alpha.client.ui.boardContainer[0].getBoundingClientRect();
    const b = board.getBoundingClientRect();
    const o = overlay.getBoundingClientRect();
    const other = document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2);
    const result = { parent: overlay.parentNode === board, bounds: Math.abs(o.left-b.left)<2 && Math.abs(o.top-b.top)<2 && Math.abs(o.width-b.width)<2 && Math.abs(o.height-b.height)<2,
      otherBoardAccessible: alpha.client.ui.boardContainer[0].contains(other), link: Boolean(overlay.querySelector('[name=leaveRoom]')) };
    beta.client.$(ui).triggerHandler(beta.client.$.Event('firstSyncEnded', { username: 'peer', failed: false }));
    return result;
  })()`);
  assert.ok(Object.values(syncOverlay).every(Boolean), 'sync overlay must cover only its board: ' + JSON.stringify(syncOverlay));

  await evaluate(`(() => {
    const client = flockRoomWorkspace.rooms[1].client;
    client.ui.mousePointer.cursor('none');
  })()`);
  await delay(50);
  assert.equal(await evaluate(`getComputedStyle(flockRoomWorkspace.rooms[1].client.ui.boardContainer[0]).cursor`), 'none', 'adopted board must use its room cursor');
  const virtualCursor = await evaluate(`(() => {
    const pointer = flockRoomWorkspace.rooms[1].client.ui.mousePointer;
    pointer.move(220, 180);
    pointer.cursor('move');
    const node = pointer.pointer[0], rect = node.getBoundingClientRect();
    return { adopted: node.ownerDocument === document, display: getComputedStyle(node).display, position: getComputedStyle(node).position, rect: rect.toJSON(), style: node.getAttribute('style') };
  })()`);
  assert.ok(virtualCursor.adopted && virtualCursor.display !== 'none' && Math.abs(virtualCursor.rect.left - 220) < 2 && Math.abs((virtualCursor.rect.top + virtualCursor.rect.bottom) / 2 - 180) < 2, 'the room virtual cursor must be visible in the shared document at the pointer position: ' + JSON.stringify(virtualCursor));
  await evaluate(`flockRoomWorkspace.rooms[1].client.ui.mousePointer.cursor('auto')`);
  await delay(50);
  assert.equal(await evaluate(`getComputedStyle(flockRoomWorkspace.rooms[1].client.ui.boardContainer[0]).cursor`), 'auto', 'adopted board must restore its room cursor');
  assert.equal(await evaluate(`getComputedStyle(flockRoomWorkspace.boards).overflow`), 'hidden', 'room headers must be clipped to the drawing area');
  assert.equal(await evaluate(`(() => {
    const workspace = flockRoomWorkspace, slot = workspace.rooms[1], previous = slot.board.style.cssText;
    Object.assign(slot.board.style, {left: '50px', top: '-75px', width: '150px', transform: 'none'});
    const r = slot.close.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    slot.board.style.cssText = previous;
    return hit !== slot.close && !slot.close.contains(hit);
  })()`), true, 'a room close button outside the drawing area must not cover other controls');

  // Rooms receive tool settings when they become active; run the same hook select() uses.
  const syncAll = () => evaluate("flockRoomWorkspace.rooms.forEach(s => flockRoomWorkspace.syncPendingTools(s))");
  const rects = () => evaluate("flockRoomWorkspace.rooms.map(s => s.client.ui.boardContainer[0].getBoundingClientRect().toJSON())");
  await evaluate("flockRoomWorkspace.active.client.ui.sidebar.toolbar.select('drag')");
  const panBefore = await rects();
  const planeBefore = await evaluate("({ plane: flockRoomWorkspace.plane, rooms: flockRoomWorkspace.rooms.map(s => ({name:s.name, world:s.world, style:s.client.ui.boardContainer[0].getAttribute('style')})) })");
  const panPoint = await evaluate(`(() => {
    const board = flockRoomWorkspace.active.client.ui.boardContainer[0];
    const r = board.getBoundingClientRect();
    for (let y = Math.max(0, Math.ceil(r.top + 10)); y < Math.min(innerHeight, r.bottom - 10); y += 15) {
      for (let x = Math.max(0, Math.ceil(r.left + 10)); x < Math.min(innerWidth, r.right - 10); x += 15) {
        const hit = document.elementFromPoint(x, y);
        if (hit && board.contains(hit)) return {x, y};
      }
    }
    return null;
  })()`);
  assert.ok(panPoint, 'active board must be reachable to pan');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...panPoint });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...panPoint, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: panPoint.x + 60, y: panPoint.y + 30, button: 'left', buttons: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: panPoint.x + 60, y: panPoint.y + 30, button: 'left', clickCount: 1 });
  const panAfter = await rects();
  const planeAfter = await evaluate("({ plane: flockRoomWorkspace.plane, rooms: flockRoomWorkspace.rooms.map(s => ({name:s.name, world:s.world, style:s.client.ui.boardContainer[0].getAttribute('style')})) })");
  const dx = panAfter[0].left - panBefore[0].left, dy = panAfter[0].top - panBefore[0].top;
  assert.ok(Math.abs(dx) > 10 || Math.abs(dy) > 10, 'drag should pan the shared plane');
  assert.equal(panAfter.every((r, i) => Math.abs((r.left - panBefore[i].left) - dx) < 2 &&
    Math.abs((r.top - panBefore[i].top) - dy) < 2), true, 'panning moves all boards together: ' + JSON.stringify({panBefore, panAfter, planeBefore, planeAfter}));
  const zoomBefore = await rects();
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: panPoint.x + dx, y: panPoint.y + dy, deltaY: -100, deltaX: 0 });
  await delay(100);
  const zoomAfter = await rects();
  const ratio = zoomAfter[0].width / zoomBefore[0].width;
  assert.ok(Math.abs(ratio - 1) > 0.01, 'wheel should zoom the shared plane');
  assert.equal(zoomAfter.every((r, i) => Math.abs(r.width / zoomBefore[i].width - ratio) < 0.01 &&
    Math.abs((r.left - zoomAfter[0].left) - (zoomBefore[i].left - zoomBefore[0].left) * ratio) < 2 &&
    Math.abs((r.top - zoomAfter[0].top) - (zoomBefore[i].top - zoomBefore[0].top) * ratio) < 2), true,
    'zoom scales every board and their separation on one plane');
  const fitPoint = await evaluate(`(() => {
    const button = document.querySelector('.bottomNavbar [name=fitButton]');
    if (!button) return null;
    const r = button.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {x: r.left + r.width / 2, y: r.top + r.height / 2, hittable: button === hit || button.contains(hit)};
  })()`);
  assert.ok(fitPoint?.hittable, 'shared Fit control must be clickable');
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: fitPoint.x, y: fitPoint.y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fitPoint.x, y: fitPoint.y, button: 'left', clickCount: 1 });
  const fitted = await evaluate(`(() => {
    const area = flockRoomWorkspace.primary.client.drawingArea.getBoundingClientRect();
    return flockRoomWorkspace.rooms.map(s => {
      const r = s.client.ui.boardContainer[0].getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left >= area.left - 2 && r.top >= area.top - 2 &&
        r.right <= area.right + 2 && r.bottom <= area.bottom + 2;
    });
  })()`);
  assert.equal(fitted.every(Boolean), true, 'Fit should bring every board into the shared view');
  // A board may not have a layout size yet when its room joins. Pan another
  // board during that window and check the late board joins the current plane.
  const delayedBefore = await evaluate(`(() => {
    const workspace = flockRoomWorkspace;
    const late = workspace.rooms[1], area = workspace.primary.client.drawingArea.getBoundingClientRect();
    const bounds = late.client.ui.boardContainer[0].getBoundingClientRect();
    late.client.ui.boardContainer[0].style.display = 'none';
    late.world = null;
    late.awaitingPlacement = {x: bounds.left - area.left, y: bounds.top - area.top};
    workspace.setupSharedPlane();
    const source = workspace.rooms[2].client.ui.boardContainer[0].getBoundingClientRect();
    return {late: bounds.toJSON(), source: source.toJSON()};
  })()`);
  const delayedPoint = await evaluate(`(() => {
    const board = flockRoomWorkspace.rooms[2].client.ui.boardContainer[0], r = board.getBoundingClientRect();
    for (let y = Math.max(0, Math.ceil(r.top + 10)); y < Math.min(innerHeight, r.bottom - 10); y += 15)
      for (let x = Math.max(0, Math.ceil(r.left + 10)); x < Math.min(innerWidth, r.right - 10); x += 15) {
        const hit = document.elementFromPoint(x, y);
        if (hit && board.contains(hit)) return {x, y};
      }
    return null;
  })()`);
  assert.ok(delayedPoint, 'visible board must remain reachable while another is loading');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...delayedPoint });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...delayedPoint, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: delayedPoint.x + 40, y: delayedPoint.y + 20, button: 'left', buttons: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: delayedPoint.x + 40, y: delayedPoint.y + 20, button: 'left', clickCount: 1 });
  await evaluate("flockRoomWorkspace.rooms[1].client.ui.boardContainer[0].style.display = 'block'; flockRoomWorkspace.layout()");
  const delayedAfter = await evaluate(`(() => {
    const w = flockRoomWorkspace;
    return {late: w.rooms[1].client.ui.boardContainer[0].getBoundingClientRect().toJSON(),
      source: w.rooms[2].client.ui.boardContainer[0].getBoundingClientRect().toJSON()};
  })()`);
  assert.ok(Math.abs(delayedAfter.source.left - delayedBefore.source.left) > 10, 'the visible board should pan');
  assert.ok(Math.abs((delayedAfter.late.left - delayedBefore.late.left) - (delayedAfter.source.left - delayedBefore.source.left)) < 2 &&
    Math.abs((delayedAfter.late.top - delayedBefore.late.top) - (delayedAfter.source.top - delayedBefore.source.top)) < 2,
    'the late-sized board should appear at its shared-plane position: ' + JSON.stringify({delayedBefore, delayedAfter}));
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: fitPoint.x, y: fitPoint.y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fitPoint.x, y: fitPoint.y, button: 'left', clickCount: 1 });
  await evaluate("flockRoomWorkspace.active.client.ui.sidebar.toolbar.select('pen')");
  for (const index of [0, 2]) {
    const stacking = await evaluate(`(() => {
      const workspace = flockRoomWorkspace;
      workspace.select(workspace.rooms[${index}]);
      const chat = workspace.active.client.chat;
      chat.show(); chat.formHolder.stop(true, true);
      const box = chat.form[0].getBoundingClientRect();
      const title = workspace.rooms[0].board, original = title.getAttribute('style');
      const area = workspace.boards.getBoundingClientRect();
      Object.assign(title.style, {left: (box.left - area.left) + 'px', top: (box.top - area.top + 5) + 'px', width: box.width + 'px'});
      const x = box.left + box.width / 2, y = box.top + 15;
      const hit = document.elementFromPoint(x, y);
      const result = { chatOnTop: chat.form[0].contains(hit), hit: hit?.outerHTML?.slice(0, 160) };
      title.setAttribute('style', original);
      chat.hide(); chat.formHolder.stop(true, true);
      return result;
    })()`);
    assert.equal(stacking.chatOnTop, true, 'chat should cover room titles: ' + JSON.stringify(stacking));
  }
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[2])");
  await evaluate("flockRoomWorkspace.active.client.chat.show()");
  assert.equal(await evaluate("flockRoomWorkspace.active.client.chatTabs.closest('.dialogTitlebar') !== null"), true);
  assert.equal(await evaluate("flockRoomWorkspace.active.client.chatTabs.querySelector('[aria-selected=true]').textContent"), "#gamma");
  const chatFrames = await evaluate(`(async () => {
    const workspace = flockRoomWorkspace;
    const previous = workspace.active.client.chat;
    const before = previous.form[0].getBoundingClientRect().toJSON();
    workspace.active.client.chatTabs.children[1].click();
    const next = workspace.active.client.chat;
    const immediate = { oldHidden: getComputedStyle(previous.formHolder[0]).display === 'none',
      newVisible: getComputedStyle(next.formHolder[0]).display !== 'none', opacity: getComputedStyle(next.form[0]).opacity,
      animations: next.form[0].getAnimations().length };
    const frames = [];
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame);
      const chat = workspace.active.client.chat;
      const node = chat.form[0];
      const style = getComputedStyle(node);
      frames.push({ active: chat.active, visible: style.display !== 'none' && style.visibility === 'visible', opacity: style.opacity,
        rect: node.getBoundingClientRect().toJSON() });
    }
    return { before, immediate, frames };
  })()`);
  assert.deepEqual(chatFrames.immediate, { oldHidden: true, newVisible: true, opacity: '1', animations: 0 });
  assert.equal(chatFrames.frames.every(f => f.active && f.visible && f.opacity === '1' && f.rect.width === chatFrames.before.width &&
    f.rect.height === chatFrames.before.height && f.rect.left === chatFrames.before.left && f.rect.top === chatFrames.before.top), true);
  assert.equal(await evaluate("flockRoomWorkspace.active.client.chatTabs.querySelector('[aria-selected=true]').textContent"), "#beta");
  assert.equal(await evaluate("flockRoomWorkspace.active.client.ui.sidebar.userList.container.text().includes('user_beta')"), true);
  const userSections = await evaluate(`Array.from(flockRoomWorkspace.active.client.userSections.children,
    section => ({ heading: section.querySelector('button').textContent, text: section.textContent }))`);
  assert.deepEqual(userSections.map(section => section.heading), ["#beta", "#alpha", "#gamma"]);
  assert.equal(userSections.every((section, index) => section.text.includes("user_" + ["beta", "alpha", "gamma"][index])), true);
  await evaluate(`(() => {
    const workspace = flockRoomWorkspace;
    workspace.rooms.forEach(slot => {
      const toolbar = slot.client.ui.sidebar.toolbar;
      const original = toolbar.select;
      toolbar.testSyncCalls = 0;
      toolbar.select = function (...args) { this.testSyncCalls++; return original.apply(this, args); };
    });
    const surface = workspace.active.client.toolSurface;
    surface.setBrush('pen');
    surface.setBrush('eraser');
  })()`);
  assert.equal(await evaluate("flockRoomWorkspace.rooms.filter(s => s !== flockRoomWorkspace.active).every(s => s.client.ui.sidebar.toolbar.testSyncCalls === 0)"), true);
  await delay(300);
  assert.equal(await evaluate("flockRoomWorkspace.rooms.filter(s => s !== flockRoomWorkspace.active).every(s => s.client.toolSurface.getCurrentBrush() === 'pen')"), true, 'inactive rooms are not updated until they become active');
  await syncAll();
  await until(() => evaluate("flockRoomWorkspace.rooms.every(s => s.client.toolSurface.getCurrentBrush() === 'eraser')"), "synchronized tool", 2000);
  await delay(250);
  assert.deepEqual(await evaluate("flockRoomWorkspace.rooms.filter(s => s !== flockRoomWorkspace.active).map(s => s.client.ui.sidebar.toolbar.testSyncCalls)"), [1, 1]);
  await evaluate("flockRoomWorkspace.active.client.ui.sidebar.toolbar.select('pen')");
  await syncAll(); await until(() => evaluate("flockRoomWorkspace.rooms.every(s => s.client.toolSurface.getCurrentBrush() === 'pen')"), "restore pen", 2000);
  const beta = pageFor(1);
  const alpha = pageFor(0);
  const savedPreferences = await evaluate(`(() => {
    ${alpha}.UI.userPreferences.setProperty("theme", "light");
    ${beta}.UI.userPreferences.setProperty("recentemojis", ["😊"]);
    return JSON.parse(JSON.parse(localStorage.getItem("fmod")).preferences).properties;
  })()`);
  assert.equal(savedPreferences.theme, "light");
  assert.deepEqual(savedPreferences.recentemojis, ["😊"]);
  const composer = await evaluate(`(() => {
    const w = ${beta};
    const input = w.UI.chatDialog.content.find('input[name="text"]')[0];
    const submit = w.UI.chatDialog.content.find('button[name="submit"]')[0];
    input.value = 'Beta only?';
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    const bounds = submit.getBoundingClientRect();
    const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
    return { disabled: submit.disabled, submit: bounds.toJSON(), hit: hit?.outerHTML?.slice(0, 250), hittable: submit === hit || submit.contains(hit) };
  })()`);
  assert.equal(composer.disabled, false);
  assert.equal(composer.hittable, true, JSON.stringify(composer));
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  assert.equal(await evaluate(`${beta}.UI.chatDialog.content.find('input[name="text"]').val()`), "Beta only");
  const sendPoint = { x: Math.round(composer.submit.left + composer.submit.width / 2), y: Math.round(composer.submit.top + composer.submit.height / 2) };
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...sendPoint, button: "left", buttons: 1, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...sendPoint, button: "left", clickCount: 1 });
  await until(() => evaluate(`${beta}.testSocket.packets.some(p => p.action === 'Chat' && p.message === 'Beta only')`), "beta chat", 2500);
  assert.equal(await evaluate(`${alpha}.testSocket.packets.some(p => p.message === 'Beta only')`), false);
  const confirmPoint = await evaluate(`(() => {
    const child = flockRoomWorkspace.rooms[1].client;
    const dialog = child.ui.dialogHandler.createConfirmation('Test confirmation');
    dialog.on('confirmationClosed', event => { window.testConfirmationResponse = event.response; });
    const button = dialog.find('a[name=ok]')[0];
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
      visible: rect.width > 0 && rect.height > 0, hittable: hit === button || button.contains(hit), hit: hit?.outerHTML?.slice(0, 250) };
  })()`);
  assert.equal(confirmPoint.visible && confirmPoint.hittable, true, JSON.stringify(confirmPoint));
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: confirmPoint.x, y: confirmPoint.y, button: "left", buttons: 1, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: confirmPoint.x, y: confirmPoint.y, button: "left", clickCount: 1 });
  assert.equal(await evaluate("window.testConfirmationResponse"), 'ok');
  await evaluate("flockRoomWorkspace.rooms[1].client.ui.dialogHandler.destroyConfirmation()");
  const immediateSwitch = await evaluate(`(() => {
    const workspace = flockRoomWorkspace;
    const chatOwner = workspace.chatOwner;
    const chatRect = chatOwner.client.chat.form[0].getBoundingClientRect().toJSON();
    workspace.active.client.toolSurface.setBrush('eraser');
    const board = workspace.rooms[0].client.ui.boardContainer[0];
    board.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
    const after = chatOwner.client.chat.form[0].getBoundingClientRect().toJSON();
    return { active: workspace.active.name, tool: workspace.active.client.toolSurface.getCurrentBrush(),
      sameChat: workspace.chatOwner === chatOwner && chatOwner.client.chat.active,
      sameGeometry: chatRect.left === after.left && chatRect.top === after.top &&
        chatRect.width === after.width && chatRect.height === after.height };
  })()`);
  assert.deepEqual(immediateSwitch, { active: "alpha", tool: "eraser", sameChat: true, sameGeometry: true });
  await evaluate("flockRoomWorkspace.chatOwner.client.chat.hide(); flockRoomWorkspace.chatOwner.client.chat.formHolder.stop(true, true)");
  await evaluate("flockRoomWorkspace.active.client.ui.sidebar.toolbar.select('pen')");
  await syncAll(); await until(() => evaluate("flockRoomWorkspace.rooms.every(s => s.client.toolSurface.getCurrentBrush() === 'pen')"), "restore pen after hover", 2000);
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[1])");
  const point = await evaluate(`(() => {
    const board = flockRoomWorkspace.rooms[0].client.ui.boardContainer[0];
    const r = board.getBoundingClientRect();
    for (let y = Math.ceil(r.top + 8); y < r.bottom - 20; y += 20) {
      for (let x = Math.ceil(r.left + 8); x < r.right - 20; x += 20) {
        const hit = document.elementFromPoint(x, y);
        if (hit && board.contains(hit)) return { x, y };
      }
    }
    return null;
  })()`);
  assert.ok(point, 'alpha board has a reachable drawing point');
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  await until(() => evaluate("flockRoomWorkspace.active.name === 'alpha'"), "hover selects alpha", 2000);
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", buttons: 1, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x + 12, y: point.y + 12, button: "left", buttons: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x + 12, y: point.y + 12, button: "left", clickCount: 1 });
  assert.equal(await evaluate("flockRoomWorkspace.active.name"), "alpha");
  await until(() => evaluate("testSocket.packets.some(p => p.command === 'BC' && p.action === 'Pd')"), "alpha stroke", 2000);
  assert.equal(await evaluate(`${beta}.testSocket.packets.some(p => p.command === 'BC' && p.action === 'Pd')`), false);
  // Exercise the adopted board through real pointer input, not direct surface calls.
  const betaPoint = await evaluate(`(() => {
    const board = flockRoomWorkspace.rooms[1].client.ui.boardContainer[0];
    const r = board.getBoundingClientRect();
    for (let y = Math.ceil(r.top + 8); y < r.bottom - 8; y += 20) {
      for (let x = Math.ceil(r.left + 8); x < r.right - 8; x += 20) {
        const hit = document.elementFromPoint(x, y);
        if (hit && board.contains(hit)) return { x, y };
      }
    }
    return null;
  })()`);
  assert.ok(betaPoint, 'beta board has a reachable drawing point: ' + JSON.stringify(await evaluate(`(() => {
    const board = flockRoomWorkspace.rooms[1].client.ui.boardContainer[0];
    const r = board.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { boards: flockRoomWorkspace.rooms.map(s => s.client.ui.boardContainer[0].getBoundingClientRect().toJSON()), hit: hit?.outerHTML?.slice(0, 200) };
  })()`)));
  const alphaStrokes = await evaluate("testSocket.packets.filter(p => p.command === 'BC' && p.action === 'Pd').length");
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...betaPoint });
  await until(() => evaluate("flockRoomWorkspace.active.name === 'beta'"), "hover selects beta", 2000);
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...betaPoint, button: "left", buttons: 1, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: betaPoint.x + 12, y: betaPoint.y + 12, button: "left", buttons: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2, button: "left", buttons: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: 2, y: 2, button: "left", clickCount: 1 });
  await until(() => evaluate(`${beta}.testSocket.packets.some(p => p.command === 'BC' && p.action === 'Pd')`), "beta stroke", 2000);
  assert.equal(await evaluate("testSocket.packets.filter(p => p.command === 'BC' && p.action === 'Pd').length"), alphaStrokes);
  const toolPoint = await evaluate(`(() => {
    const slot = flockRoomWorkspace.rooms[1];
    const button = slot.client.ui.sidebar.toolbar.container.find('[name=eraser]')[0];
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
      hittable: hit === button || button.contains(hit), hit: hit?.outerHTML?.slice(0, 200), active: flockRoomWorkspace.active.name,
      mounted: flockRoomWorkspace.mountedSidebar?.name, sameSidebar: slot.client.ui.sidebar.container[0].contains(hit),
      targetConnected: button.isConnected, targetOwner: button.ownerDocument === document,
      parent: slot.client.ui.sidebar.container[0].parentElement?.outerHTML?.slice(0, 150),
      hitParent: hit?.closest('#sidebar')?.parentElement?.outerHTML?.slice(0, 150) };
  })()`);
  assert.equal(toolPoint.hittable, true, JSON.stringify(toolPoint));
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: toolPoint.x, y: toolPoint.y, button: "left", buttons: 1, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: toolPoint.x, y: toolPoint.y, button: "left", clickCount: 1 });
  assert.equal(await evaluate(`${beta}.room.myself.surface.getCurrentBrush()`), 'eraser', 'visible active room tool button should work');
  await syncAll(); await until(() => evaluate("flockRoomWorkspace.rooms.every(s => s.client.toolSurface.getCurrentBrush() === 'eraser')"), "sync clicked tool", 2000);
  await evaluate("flockRoomWorkspace.active.client.ui.sidebar.toolbar.select('pen')");
  await syncAll(); await until(() => evaluate("flockRoomWorkspace.rooms.every(s => s.client.toolSurface.getCurrentBrush() === 'pen')"), "restore clicked tool", 2000);
  // The Tool options brush menu opens on top, for a room in a frame and for the first room.
  for (const index of [1, 0]) {
    await evaluate(`flockRoomWorkspace.select(flockRoomWorkspace.rooms[${index}]);
      flockRoomWorkspace.rooms[${index}].client.ui.sidebar.toolbar.select('custom')`);
    // The catalog opens only once the custom brush has loaded, as it would for a real click.
    await until(() => evaluate(`(() => { const s = flockRoomWorkspace.rooms[${index}];
      return (s.frame ? s.frame.contentWindow : window).eval('room.myself.surface.brushHandler.brush instanceof NewClassL5961_brushStart'); })()`),
      "custom brush loads in room " + index, 8000);
    const rowPoint = await evaluate(`(() => {
      const row = flockRoomWorkspace.rooms[${index}].client.ui.sidebar.container[0].querySelector('.brushPreviewRow');
      const rect = row.getBoundingClientRect();
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, hittable: row.contains(hit), hit: hit?.outerHTML?.slice(0, 150) };
    })()`);
    assert.equal(rowPoint.hittable, true, JSON.stringify(rowPoint));
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: rowPoint.x, y: rowPoint.y, button: "left", buttons: 1, clickCount: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: rowPoint.x, y: rowPoint.y, button: "left", clickCount: 1 });
    const catalog = `flockRoomWorkspace.rooms[${index}].client.ui.brushCatalog`;
    await until(() => evaluate(`!!${catalog}?.isVisible()`), "brush catalog opens in room " + index, 8000);
    const seen = await evaluate(`(() => {
      const panel = ${catalog}.container[0].querySelector('.brushCatalogPanel');
      const rect = panel.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return { onTop: panel.contains(hit), size: rect.width > 100 && rect.height > 100, hit: hit?.outerHTML?.slice(0, 150) };
    })()`);
    assert.equal(seen.onTop && seen.size, true, "brush catalog visible in room " + index + ": " + JSON.stringify(seen));
    if (index === 0) {
      // Save brush: keeps the brush in use under "Yours" with a name box, the name is editable,
      // and picking the saved tile later brings its options back.
      const brushRef = `flockRoomWorkspace.rooms[0].client.room.myself.surface.brushHandler.brush`;
      await evaluate(`localStorage.removeItem('flocktauri.savedBrushes'); flockRoomWorkspace.rooms[0].client.room.myself.surface.setBrushOptions({ spacing: 37 })`);
      const clickAt = async selector => {
        const p = await evaluate(`(() => { const el = ${catalog}.container[0].querySelector(${JSON.stringify(selector)});
          const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
          return { x, y, hittable: el.contains(document.elementFromPoint(x, y)) }; })()`);
        assert.equal(p.hittable, true, selector + " is clickable: " + JSON.stringify(p));
        await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", buttons: 1, clickCount: 1 });
        await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 1 });
      };
      const foot = await evaluate(`[...${catalog}.container[0].querySelectorAll('.brushCatalogFoot a')].map(a => a.getAttribute('name'))`);
      assert.deepEqual(foot, ['save', 'edit'], 'Save brush sits next to Edit brush');
      const saveShown = () => evaluate(`${catalog}.container[0].querySelector('a[name="save"]').offsetParent !== null`);
      // Unchanged preset: no Save brush. Change a setting and it shows.
      await evaluate(`${catalog}.pick(${catalog}.catalog.brushes[0])`);
      await until(() => evaluate(`!${catalog}.isVisible() && !!${catalog}.currentEntry()`), "catalog brush picked", 8000);
      await evaluate(`${catalog}.show(${catalog}.anchor)`);
      await until(() => evaluate(`${catalog}.isVisible()`), "catalog reopens", 4000);
      assert.equal(await saveShown(), false, 'Save brush hidden while the brush is an unchanged preset');
      await evaluate(`${catalog}.hide(); flockRoomWorkspace.rooms[0].client.room.myself.surface.setBrushOptions({ spacing: 37 }); ${catalog}.show(${catalog}.anchor)`);
      await until(() => evaluate(`${catalog}.isVisible()`), "catalog reopens after a change", 4000);
      assert.equal(await saveShown(), true, 'Save brush shows once the preset is changed');
      assert.ok(await evaluate(`(() => { const f = ${catalog}.container[0].querySelectorAll('.brushCatalogFoot a');
        return f[1].getBoundingClientRect().left - f[0].getBoundingClientRect().right >= 6; })()`), 'gap between Save brush and Edit brush');
      await clickAt('a[name="save"]');
      await until(() => evaluate(`document.activeElement?.classList.contains('brushCatalogRenameInput')`), "saved brush name box focused", 3000);
      const yours = await evaluate(`(() => { const grid = ${catalog}.container[0].querySelector('.brushCatalogGrid');
        const first = grid.querySelector('.brushCatalogSection'); const tile = grid.querySelector('.brushCatalogTile');
        return { section: first?.textContent, saved: tile?.classList.contains('brushCatalogSaved'), preview: (tile?.querySelector('img')?.src || '').startsWith('data:image/png') }; })()`);
      assert.deepEqual(yours, { section: 'Yours', saved: true, preview: true }, 'saved brush shows first under Yours');
      await cdp("Input.insertText", { text: "Fluffy" });
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      const stored = await evaluate(`JSON.parse(localStorage.getItem('flocktauri.savedBrushes'))`);
      assert.equal(stored.length, 1);
      assert.equal(stored[0].name, 'Fluffy', 'rename is stored');
      assert.equal(stored[0].options.spacing, 37, 'saved options hold the brush in use');
      assert.equal(await evaluate(`${catalog}.isVisible() && ${catalog}.container[0].querySelector('.brushCatalogSaved .brushCatalogTileName span').textContent`), 'Fluffy');
      // The pencil reopens the name box.
      await clickAt('.brushCatalogSaved .brushCatalogStar');
      await until(() => evaluate(`document.activeElement?.classList.contains('brushCatalogRenameInput')`), "rename box reopens", 2000);
      await cdp("Input.insertText", { text: "Discarded" });
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      assert.equal(await evaluate(`${catalog}.isVisible() && JSON.parse(localStorage.getItem('flocktauri.savedBrushes'))[0].name`), 'Fluffy', 'Escape keeps the old name and the catalog');
      await evaluate(`flockRoomWorkspace.rooms[0].client.room.myself.surface.setBrushOptions({ spacing: 80 })`);
      await clickAt('.brushCatalogSaved img');
      await until(() => evaluate(`!${catalog}.isVisible() && ${brushRef}.getOption('spacing') == 37`), "picking the saved brush restores it", 3000);
      await evaluate(`${catalog}.show(${catalog}.anchor)`);
      await until(() => evaluate(`${catalog}.isVisible()`), "catalog reopens on the saved brush", 4000);
      assert.equal(await evaluate(`${catalog}.category === 'mine' && ${catalog}.container[0].querySelector('a[name="save"]').offsetParent === null`), true,
        'reopening after a saved brush lands on the star tab with Save brush hidden');
      await evaluate(`${catalog}.hide()`);
      const labelState = () => evaluate(`(() => { const c = ${catalog}; const e = c.currentEntry();
        return { entry: e && e.name, labels: [...document.querySelectorAll('.brushPreviewRow .brushPreviewName')].map(x => x.textContent) }; })()`);
      try {
        await until(async () => { const l = await labelState(); return l.entry === 'Fluffy' && l.labels.includes('Fluffy'); }, "label shows the saved name", 2000);
      } catch (e) {
        const extra = await evaluate(`(() => { const c = ${catalog}; const rows = document.querySelectorAll('.brushPreviewName');
          const before = [...rows].map(r => [r.textContent, r.style.display, r.isConnected]);
          c.updateLabel();
          return { before, after: [...rows].map(r => r.textContent), sameUI: window.UI === flockRoomWorkspace.rooms[0].client.ui,
            uiCat: !!window.UI.brushCatalog, same: window.UI.brushCatalog === c }; })()`);
        throw new Error("label shows the saved name: " + JSON.stringify(await labelState()) + " " + JSON.stringify(extra));
      }
      // Delete takes two clicks on the bin; the first only arms it.
      await evaluate(`${catalog}.show(${catalog}.anchor)`);
      await until(() => evaluate(`${catalog}.isVisible() && !!${catalog}.container[0].querySelector('.brushCatalogSaved .brushCatalogDelete')`), "bin on the saved tile", 4000);
      await clickAt('.brushCatalogSaved .brushCatalogDelete');
      assert.equal(await evaluate(`JSON.parse(localStorage.getItem('flocktauri.savedBrushes')).length`), 1, 'one click on the bin does not delete');
      await clickAt('.brushCatalogSaved .brushCatalogDelete');
      assert.equal(await evaluate(`JSON.parse(localStorage.getItem('flocktauri.savedBrushes')).length`), 0, 'second click deletes the saved brush');
      assert.equal(await evaluate(`${catalog}.isVisible() && !${catalog}.container[0].querySelector('.brushCatalogSaved')`), true, 'the tile is gone and the catalog stays open');
      await evaluate(`${catalog}.hide(); localStorage.removeItem('flocktauri.savedBrushes')`);
      // Hovering picks the active room: put the pointer back where the catalog was opened from.
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: rowPoint.x, y: rowPoint.y });
    }
    await evaluate(`${catalog}.hide()`);
  }
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[1]); flockRoomWorkspace.active.client.ui.sidebar.toolbar.select('pen')");
  await syncAll(); await until(() => evaluate("flockRoomWorkspace.rooms.every(s => s.client.toolSurface.getCurrentBrush() === 'pen')"), "restore pen after catalog", 2000);
  await evaluate("document.activeElement?.blur()");
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "e", code: "KeyE", windowsVirtualKeyCode: 69 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "e", code: "KeyE", windowsVirtualKeyCode: 69 });
  await until(() => evaluate(`${beta}.room.myself.surface.getCurrentBrush() === 'eraser'`), "secondary keyboard shortcut", 1000);
  await syncAll(); await until(() => evaluate("flockRoomWorkspace.rooms.every(s => s.client.toolSurface.getCurrentBrush() === 'eraser')"), "sync keyboard tool", 2000);
  await evaluate("flockRoomWorkspace.active.client.ui.sidebar.toolbar.select('pen')");
  await syncAll(); await until(() => evaluate("flockRoomWorkspace.rooms.every(s => s.client.toolSurface.getCurrentBrush() === 'pen')"), "restore keyboard tool", 2000);
  // Shared-plane zoom steps are a constant percentage at every scale, and every board follows.
  const steps = await evaluate(`(() => {
    const w = flockRoomWorkspace, ui = w.active.client.ui, board = w.active.client.room.board;
    const expected = board.zoomStep < 0.25 ? 1.1 : 1.25;
    const x = innerWidth / 2, y = innerHeight / 2, out = [];
    for (const scale of [0.3, 0.6, 1.2]) {
      w.active.client.planeHooks.scale.call(board, scale);
      const before = board.scale;
      ui.zoomToScreenPoint(x, y, 'zoomIn');
      out.push({ ratio: board.scale / before, expected, same: w.rooms.every(s => Math.abs(s.client.room.board.scale - board.scale) < 0.0001) });
    }
    return out;
  })()`);
  assert.equal(steps.every(s => Math.abs(s.ratio - s.expected) < 0.06 && s.same), true, 'zoom steps: ' + JSON.stringify(steps));
  // Chat tabs shorten long room names and show each room's unread count.
  const tabState = await evaluate(`(() => {
    const w = flockRoomWorkspace, slot = w.rooms[1], oldName = slot.name;
    slot.name = 'averylongroomname';
    const client = slot.client;
    client.$(client.chat).triggerHandler(client.$.Event('unreadMessages', { messages: 3 }));
    const tab = [...w.rooms[0].client.chatTabs.querySelectorAll('.flock-room-tab')][1];
    const result = { text: tab.firstChild.textContent, title: tab.title, badge: tab.querySelector('.flock-room-tab-badge')?.textContent };
    client.$(client.chat).triggerHandler(client.$.Event('unreadMessages', { messages: 0 }));
    result.cleared = !w.rooms[0].client.chatTabs.querySelector('.flock-room-tab-badge');
    slot.name = oldName;
    w.renderNativeTabs();
    return result;
  })()`);
  assert.deepEqual(tabState, { text: '#averylon...', title: '#averylongroomname', badge: '3', cleared: true });
  // The topbar chat badge adds every room's unread messages together, including the primary room's own event.
  const badgeState = await evaluate(`(async () => {
    const w = flockRoomWorkspace, badge = () => document.querySelector('a[name="chatButton"] > .badge[name="counter"]')?.textContent || '0';
    const fire = (slot, messages) => slot.client.$(slot.client.chat).triggerHandler(slot.client.$.Event('unreadMessages', { messages }));
    const out = {};
    fire(w.rooms[1], 3); await Promise.resolve(); out.second = badge();
    fire(w.rooms[0], 2); await Promise.resolve(); out.both = badge();
    fire(w.rooms[1], 0); fire(w.rooms[0], 0); await Promise.resolve(); out.cleared = badge();
    return out;
  })()`);
  assert.deepEqual(badgeState, { second: '3', both: '5', cleared: '0' }, 'topbar chat badge shows the combined unread count');
  // The active room's users are listed first, and activating another room moves it to the top.
  const sectionOrder = await evaluate(`(() => {
    const w = flockRoomWorkspace, heads = () => [...w.mountedSidebar.client.userSections.querySelectorAll('.flock-room-user-heading')].map(n => n.textContent);
    const out = { first: heads()[0] === '#' + w.active.name };
    const other = w.rooms.find(s => s !== w.active);
    const previous = w.active;
    w.select(other, true);
    out.moved = heads()[0] === '#' + other.name && heads().length === w.rooms.length;
    w.select(previous, true);
    return out;
  })()`);
  assert.deepEqual(sectionOrder, { first: true, moved: true }, 'active room users come first');
  // A flagged troll in another room puts that room's users above the active room's, so they can be muted fast.
  const trollOrder = await evaluate(`(() => {
    const w = flockRoomWorkspace, heads = () => [...w.mountedSidebar.client.userSections.querySelectorAll('.flock-room-user-heading')].map(n => n.textContent);
    const other = w.rooms.find(s => s !== w.active);
    const body = other.client.userTable.querySelector('tbody') || other.client.userTable;
    const row = document.createElement('tr');
    row.className = 'someoneelse troll';
    row.setAttribute('name', 'griefer');
    body.append(row);
    w.renderUserSections();
    const out = { trollFirst: heads()[0] === '#' + other.name, activeSecond: heads()[1] === '#' + w.active.name };
    row.remove();
    w.renderUserSections();
    out.restored = heads()[0] === '#' + w.active.name;
    return out;
  })()`);
  assert.deepEqual(trollOrder, { trollFirst: true, activeSecond: true, restored: true }, 'a room with a troll is listed first');
  // A room that is still loading ignores its own delayed fit and center until it has been laid out, however long that takes.
  const loadingFit = await evaluate(`(async () => {
    const w = flockRoomWorkspace, slot = w.rooms[1], node = slot.client.ui.boardContainer[0];
    const before = JSON.stringify(w.plane);
    slot.positioning = true; slot.positionSettling = false;
    node.style.display = 'none';
    await new Promise(r => setTimeout(r, 1700));
    slot.client.ui.fitToScreen(); slot.client.ui.centerBoard();
    const unchanged = JSON.stringify(w.plane) === before && slot.positioning;
    node.style.display = 'block'; w.layout();
    const settling = slot.positionSettling;
    clearTimeout(slot.positioningTimer); slot.positioning = false;
    return { unchanged, settling };
  })()`);
  assert.deepEqual(loadingFit, { unchanged: true, settling: true }, 'loading room does not move the shared view');
  // Holding Space and dragging pans the shared plane from anywhere, without touching any room.
  const spacePoint = await evaluate(`(() => {
    const w = flockRoomWorkspace, area = w.primary.client.nativeDrawingRect();
    const boards = w.rooms.map(s => s.client.ui.boardContainer[0]);
    for (let y = area.top + 8; y < area.bottom - 8; y += 12) for (let x = area.left + 8; x < area.right - 8; x += 12) {
      const hit = document.elementFromPoint(x, y);
      if (hit && !boards.some(b => b.contains(hit)) && (w.primary.client.drawingArea.contains(hit) || w.root.contains(hit))) return { x, y };
    }
    return null;
  })()`);
  assert.ok(spacePoint, 'an empty point in the drawing area is needed for the space pan test');
  const activeBeforeSpace = await evaluate("flockRoomWorkspace.rooms.indexOf(flockRoomWorkspace.active)");
  const spaceBefore = await rects();
  const ownCursors = () => evaluate("flockRoomWorkspace.rooms.map(({client}) => client.room.myself.surface.cursor.isVisible())");
  const hidePackets = () => evaluate("flockRoomWorkspace.rooms.map(({client}) => client.socket.ws.packets.filter(p => p.command === 'BC' && p.action === 'Phi').length)");
  await evaluate(`flockRoomWorkspace.rooms.forEach(({client}) => {
    client.room.myself.surface.penShow();
    client.room.myself.frameBuffer.execFrame();
    client.socket.execFrame();
  })`);
  assert.deepEqual(await ownCursors(), [true, true, true], 'each room starts with our drawing cursor visible');
  const previousHides = await hidePackets();
  await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  assert.equal(await evaluate("document.body.classList.contains('flock-room-space-pan') && !document.querySelector('.flock-room-pan-cursor').hidden"), true, 'space shows the move cursor');
  assert.deepEqual(await ownCursors(), [false, false, false], 'space hides our drawing cursor on every board');
  await until(async () => (await hidePackets()).every((count, i) => count === previousHides[i] + 1), 'each room announces cursor hiding', 2000);
  await evaluate("flockRoomWorkspace.rooms.forEach(({client}) => client.room.myself.surface.penShow())");
  assert.deepEqual(await ownCursors(), [false, false, false], 'the cursors stay hidden while space is held');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spacePoint });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...spacePoint, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spacePoint.x + 40, y: spacePoint.y + 25, button: 'left', buttons: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spacePoint.x + 80, y: spacePoint.y + 50, button: 'left', buttons: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: spacePoint.x + 80, y: spacePoint.y + 50, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  await delay(150);
  const spaceAfter = await rects();
  assert.equal(spaceAfter.every((r, i) => Math.abs(r.left - spaceBefore[i].left - 80) < 2 && Math.abs(r.top - spaceBefore[i].top - 50) < 2), true,
    'space drag pans every board: ' + JSON.stringify({ spaceBefore, spaceAfter }));
  assert.equal(await evaluate("flockRoomWorkspace.rooms.indexOf(flockRoomWorkspace.active)"), activeBeforeSpace, 'space pan does not change the active room');
  assert.equal(await evaluate("!document.body.classList.contains('flock-room-space-pan') && document.querySelector('.flock-room-pan-cursor').hidden"), true, 'releasing space hides the move cursor');
  assert.equal(await evaluate("flockRoomWorkspace.active.client.room.myself.surface.penShow()"), true, 'the drawing cursor can return after space is released');
  // Moving onto another board while Space is held swallows its pointerenter. Releasing Space
  // must still hand that board the input at once, without leaving and re-entering it.
  const otherBoard = await evaluate(`(() => {
    const w = flockRoomWorkspace;
    for (const [index, slot] of w.rooms.entries()) {
      if (slot === w.active) continue;
      const board = slot.client.ui.boardContainer[0], r = board.getBoundingClientRect();
      for (let y = r.top + 10; y < r.bottom - 10; y += 10) for (let x = r.left + 10; x < r.right - 10; x += 10) {
        if (board.contains(document.elementFromPoint(x, y))) return { index, x, y };
      }
    }
    return null;
  })()`);
  assert.ok(otherBoard, 'a visible point on another board is needed for the space release test');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spacePoint });
  await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: otherBoard.x, y: otherBoard.y });
  assert.notEqual(await evaluate("flockRoomWorkspace.rooms.indexOf(flockRoomWorkspace.active)"), otherBoard.index, 'held space keeps the board under the pointer inactive');
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  assert.equal(await evaluate("flockRoomWorkspace.rooms.indexOf(flockRoomWorkspace.active)"), otherBoard.index, 'releasing space activates the board under the pointer');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: otherBoard.x + 3, y: otherBoard.y + 2 });
  assert.equal(await evaluate("flockRoomWorkspace.active.client.ui.overBoard"), true, 'the first move after space release is over the new board');
  // Without Space, a plain move onto a board that slid under a still pointer activates it too.
  await evaluate(`flockRoomWorkspace.select(flockRoomWorkspace.rooms[${otherBoard.index === 0 ? 1 : 0}])`);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: otherBoard.x + 5, y: otherBoard.y + 4 });
  assert.equal(await evaluate("flockRoomWorkspace.rooms.indexOf(flockRoomWorkspace.active)"), otherBoard.index, 'a move over an inactive board activates it');
  await evaluate(`flockRoomWorkspace.select(flockRoomWorkspace.rooms[${activeBeforeSpace}])`);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spacePoint });
  // Holding Space and scrolling zooms the shared plane even with a drawing tool, and leaves brush size alone.
  await evaluate("flockRoomWorkspace.active.client.ui.sidebar.toolbar.select('pen')");
  const spaceZoomSize = await evaluate("flockRoomWorkspace.active.client.room.myself.surface.getBrushOptionObject('size').value");
  const spaceZoomBefore = await rects();
  await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spacePoint });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', ...spacePoint, deltaY: -100, deltaX: 0 });
  await delay(150);
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  const spaceZoomAfter = await rects();
  assert.ok(Math.abs(spaceZoomAfter[0].width / spaceZoomBefore[0].width - 1) > 0.01, 'space + wheel zooms the shared plane');
  assert.equal(await evaluate("flockRoomWorkspace.active.client.room.myself.surface.getBrushOptionObject('size').value"), spaceZoomSize, 'space + wheel leaves brush size alone');
  // Scrolling over a secondary board must resize the active room's brush, not the primary room's.
  const wheelTarget = await evaluate(`(() => {
    const workspace = flockRoomWorkspace;
    const slot = workspace.rooms.find(s => s !== workspace.primary);
    const rect = slot.client.ui.boardContainer[0].getBoundingClientRect();
    for (let y = rect.top + 20; y < rect.bottom - 5; y += 20) for (let x = rect.left + 20; x < rect.right - 5; x += 20) {
      const hit = document.elementFromPoint(x, y);
      if (hit && slot.client.ui.boardContainer[0].contains(hit)) return { x, y, index: workspace.rooms.indexOf(slot) };
    }
    return null;
  })()`);
  assert.ok(wheelTarget, 'a secondary board point must be reachable for wheel test');
  const target = pageFor(wheelTarget.index);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: wheelTarget.x, y: wheelTarget.y });
  await until(() => evaluate(`flockRoomWorkspace.active === flockRoomWorkspace.rooms[${wheelTarget.index}]`), 'hover selects secondary room', 1000);
  const sizeOf = page => evaluate(`${page}.room.myself.surface.getBrushOptionObject('size').value`);
  await evaluate(`${target}.UI.sidebar.toolbar.select('pen')`);
  const sizeBefore = { target: await sizeOf(target), primary: await sizeOf('window') };
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wheelTarget.x, y: wheelTarget.y, deltaY: -100, deltaX: 0 });
  await delay(150);
  assert.notEqual(await sizeOf(target), sizeBefore.target, 'wheel over a secondary board changes its brush size');
  await syncAll();
  await until(() => evaluate(`flockRoomWorkspace.rooms.every(s => s.client.room.myself.surface.getBrushOptionObject('size').value === ${target}.room.myself.surface.getBrushOptionObject('size').value)`),
    'brush size synchronized across rooms', 2000);
  // Color, size and tool changes made in the active room reach every room, including after a room joins.
  await evaluate(`${target}.room.myself.surface.setColor('#336699')`);
  await syncAll(); await syncAll();
  await until(() => evaluate("flockRoomWorkspace.rooms.every(s => String(s.client.room.myself.surface.drawColor).toLowerCase() === String(flockRoomWorkspace.active.client.room.myself.surface.drawColor).toLowerCase())"),
    'color synchronized across rooms', 2000);
  // Toolbar icons must not overlap in the mounted sidebar.
  const overlaps = await evaluate(`(() => {
    const workspace = flockRoomWorkspace;
    const out = [];
    for (const slot of workspace.rooms) {
      workspace.select(slot, true);
      workspace.layout();
      const icons = [...slot.client.ui.sidebar.container[0].querySelectorAll('#drawingTools a')]
        .map(a => a.getBoundingClientRect()).filter(r => r.height > 0);
      if (!icons.length) out.push(slot.name + ': no icons');
      icons.slice(1).forEach((r, i) => { if (r.top < icons[i].bottom - 1) out.push(slot.name + ': icon ' + (i + 1) + ' overlaps'); });
    }
    return out;
  })()`);
  assert.deepEqual(overlaps, [], 'toolbar icons overlap: ' + JSON.stringify(overlaps));
  // A modifier held in one room must not stay stuck when the pointer moves to another room.
  const modifiers = await evaluate(`(() => {
    const uis = flockRoomWorkspace.rooms.map(s => s.client.ui);
    const first = uis[0], second = uis[1];
    flockRoomWorkspace.active = flockRoomWorkspace.rooms[0];
    const ev = (type, extra) => new KeyboardEvent(type, Object.assign({ bubbles: true }, extra));
    document.body.dispatchEvent(ev('keydown', { key: 'Shift', keyCode: 16, which: 16, shiftKey: true }));
    flockRoomWorkspace.active = flockRoomWorkspace.rooms[1];
    document.body.dispatchEvent(ev('keydown', { key: 'a', keyCode: 65, which: 65, shiftKey: true }));
    const state = { oldReleased: first.holdingSHIFT === false, newHeld: second.holdingSHIFT === true };
    document.body.dispatchEvent(ev('keyup', { key: 'Shift', keyCode: 16, which: 16, shiftKey: false }));
    document.body.dispatchEvent(ev('keyup', { key: 'a', keyCode: 65, which: 65 }));
    uis.forEach(ui => { ui.holdingSHIFT = false; });
    return state;
  })()`);
  assert.deepEqual(modifiers, { oldReleased: true, newHeld: true });
  const topbarPoint = await evaluate(`(() => {
    const button = document.querySelector('#topbar [name=chatButton]');
    if (!button) return null;
    const r = button.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, hittable: button === hit || button.contains(hit) };
  })()`);
  assert.ok(topbarPoint?.hittable, 'shared Chat button must be clickable');
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: topbarPoint.x, y: topbarPoint.y, button: "left", buttons: 1, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: topbarPoint.x, y: topbarPoint.y, button: "left", clickCount: 1 });
  await until(() => evaluate(`${beta}.UI.chatDialog.active`), "topbar opens active room chat", 1500);
  await evaluate(`${beta}.UI.chatDialog.hide(); ${beta}.UI.chatDialog.formHolder.stop(true, true)`);
  await evaluate(`flockRoomWorkspace.select(flockRoomWorkspace.rooms[0]); ${beta}.room.setTools({ eraser: false }); flockRoomWorkspace.active.client.toolSurface.setBrush('eraser')`);
  await delay(250);
  assert.equal(await evaluate(`${beta}.room.myself.surface.getCurrentBrush()`), "pen");
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[1]); flockRoomWorkspace.active.client.toolSurface.setColor('#123456')");
  await delay(250);
  assert.equal(await evaluate("flockRoomWorkspace.rooms[0].client.toolSurface.getCurrentBrush()"), "eraser");
  await evaluate(`${beta}.room.setTools({ eraser: true })`);
  await until(() => evaluate(`${beta}.room.myself.surface.getCurrentBrush() === 'eraser'`), "restored available tool", 2000);
  await evaluate(`${beta}.testSocket.readyState = 3; ${beta}.testSocket.onclose({ code: 1006 })`);
  await until(() => evaluate("!flockRoomWorkspace.rooms[1].connected"), "beta reconnecting", 2000);
  assert.equal(await evaluate("flockRoomWorkspace.rooms[0].connected && flockRoomWorkspace.rooms[2].connected"), true);
  await until(() => evaluate("flockRoomWorkspace.rooms[1].connected"), "beta reconnected", 9000);
  // Private chats with the same name in different rooms stay separate, say which room they are in, and stay reachable.
  const win = index => "(flockRoomWorkspace.rooms[" + index + "].frame?.contentWindow || window)";
  // The same anonymous name is in two rooms; one more user is only in beta.
  for (const [index, names] of [[0, ["Anonymous7"]], [1, ["Anonymous7", "OnlyBeta"]]]) {
    for (const name of names) {
      await evaluate(`${win(index)}.testSocket.emit({ command: "JOINED", username: "${name}", rank: "UU" })`);
      await until(() => evaluate(`!!${win(index)}.room.users["${name}"]`), name + " joined room " + index);
    }
  }
  const openUserMenu = async (room, name) => {
    await evaluate(`(() => {
      const sidebar = flockRoomWorkspace.mountedSidebar.client.ui.sidebar;
      if (sidebar.collapsed) sidebar.uncollapse();
    })()`);
    const point = await evaluate(`(() => {
      const sections = flockRoomWorkspace.mountedSidebar.client.userSections;
      const section = [...sections.children].find(s => s.firstElementChild.textContent === '#${room}');
      const row = [...section.querySelectorAll('tr[name]')].find(r => r.getAttribute('name') === '${name}');
      row.scrollIntoView({ block: 'nearest' });
      const bounds = row.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, hittable: row.contains(hit), hit: hit?.outerHTML.slice(0, 200) };
    })()`);
    assert.equal(point.hittable, true, `${name} in ${room} is clickable: ${JSON.stringify(point)}`);
    const { x, y } = point;
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", clickCount: 1 });
    assert.deepEqual(await evaluate("flockRoomWorkspace.rooms.filter(slot => slot.client.ui.contextMenu.isOpen()).map(slot => slot.name)"), [room]);
  };
  const menuHas = (index, key) => evaluate(`${win(index)}.UI.contextMenu.items.some(item => item.data('contextMenuKey') === '${key}')`);
  const chooseMenu = (index, key) => evaluate(`${win(index)}.UI.contextMenu.items.find(item => item.data('contextMenuKey') === '${key}')[0].click()`);
  const sendPm = async (index, name, text) => {
    assert.equal(await evaluate(`${win(index)}.UI.chatDialog.currentChannel`), "@" + name);
    await evaluate(`(() => {
      const { content } = ${win(index)}.UI.chatDialog;
      content.find('input[name="text"]').val(${JSON.stringify(text)});
      content.find('button[name="submit"]')[0].click();
    })()`);
    const gotPm = i => evaluate(`${win(i)}.testSocket.packets.some(p => p.command === 'USERSET' && p.action === 'Chat' &&
      p.chattype === 'user' && p.chatname === '${name}' && p.message === ${JSON.stringify(text)})`);
    await until(() => gotPm(index), `private message from room ${index}`, 2500);
    assert.equal(await gotPm(1 - index), false, "the other room must receive no copy of the PM");
  };

  await evaluate(`${win(0)}.room.setPrivileges({ ...${win(0)}.room.privileges, pundo: true, roommanager: false, kick: false });
    ${win(1)}.room.setPrivileges({ ...${win(1)}.room.privileges, pundo: false, roommanager: true, kick: true, deletechatmessages: true });
    flockRoomWorkspace.select(flockRoomWorkspace.rooms[0]);`);
  await openUserMenu("beta", "Anonymous7"); // opens beta's menu from its inactive sidebar section
  assert.equal(await menuHas(1, "Kick"), true);
  await chooseMenu(1, "Pm");
  assert.equal(await evaluate(`${win(0)}.UI.chatDialog.active`), false);
  await sendPm(1, "Anonymous7", "Beta private message");

  await evaluate(`${win(1)}.UI.chatDialog.selectChannel('public', 'room');
    ${win(1)}.testSocket.emit({ command: 'CHATMSG', from: 'Anonymous7', chattype: 'room', chatname: 'public', message: 'Mock moderation target', id: '214' })`);
  const betaMessage = `${win(1)}.UI.chatDialog.content.find('.msgLine[data-id="214"]')[0]`;
  await until(() => evaluate(`!!${betaMessage}`), "beta's room chat message");
  await evaluate(`${betaMessage}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  assert.equal(await menuHas(1, "delete"), true, "the adopted chat opens its specific message menu");
  await chooseMenu(1, "delete");
  await evaluate(`${win(1)}.UI.dialogHandler.confirmationContainer.find('a[name="ok"]')[0].click()`);
  const gotDelete = index => evaluate(`${win(index)}.testSocket.packets.some(p => p.action === 'ChatDelete' && p.id === '214')`);
  await until(() => gotDelete(1), "beta chat moderation", 2500);
  assert.equal(await gotDelete(0), false);
  await evaluate(`${win(1)}.UI.chatDialog.hide(); ${win(1)}.UI.chatDialog.formHolder.stop(true, true)`);

  await openUserMenu("beta", "Anonymous7"); // the adopted beta sidebar still opens its own menu
  await chooseMenu(1, "Kick");
  const gotKick = index => evaluate(`${win(index)}.testSocket.packets.some(p => p.command === 'MODERATION' && p.action === 'Kick' && p.username === 'Anonymous7')`);
  await until(() => gotKick(1), "beta moderation", 2500);
  assert.equal(await gotKick(0), false, "moderation must stay in beta");

  await openUserMenu("beta", "OnlyBeta");
  await chooseMenu(1, "Pm");
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[0], true)");
  await openUserMenu("alpha", "Anonymous7");
  assert.equal(await menuHas(0, "Kick"), false, "alpha keeps its own moderation privileges");
  await chooseMenu(0, "Pm");
  assert.equal(await evaluate(`${win(1)}.UI.chatDialog.active`), false, "a new PM replaces the chat retained from another board");
  await sendPm(0, "Anonymous7", "Alpha private message");

  await until(() => evaluate(`flockRoomWorkspace.rooms.every(slot => slot.client.pmList)`), "PM lists attached");
  await delay(100);
  const pmItems = index => evaluate(`Array.from(flockRoomWorkspace.rooms[${index}].client.pmList.children, n => n.textContent)`);
  assert.deepEqual(await pmItems(2), ["@Anonymous7 #alpha", "@Anonymous7 #beta", "@OnlyBeta #beta"], "gamma lists the PM tabs of both other rooms");
  assert.deepEqual(await pmItems(0), ["@Anonymous7 #beta", "@OnlyBeta #beta"], "alpha lists beta's PM tabs, not its own");
  assert.equal(await evaluate(`flockRoomWorkspace.rooms[0].client.chat.content[0].querySelector('.channelTitle[data-name=Anonymous7] .channelCaption').textContent`), "@Anonymous7 #alpha");
  assert.equal(await evaluate(`flockRoomWorkspace.rooms[1].client.chat.content[0].querySelector('.channelTitle[data-name=Anonymous7] .channelCaption').textContent`), "@Anonymous7 #beta");
  await evaluate(`flockRoomWorkspace.select(flockRoomWorkspace.rooms[0]); flockRoomWorkspace.rooms[0].client.pmList.children[0].click()`);
  assert.equal(await evaluate(`flockRoomWorkspace.active.name + " " + ${win(1)}.UI.chatDialog.currentChannel`), "beta @Anonymous7", "opening another room's PM switches to that room");
  await evaluate(`${win(1)}.UI.chatDialog.closeChannel("OnlyBeta", "user")`);
  await delay(100);
  assert.deepEqual(await pmItems(0), ["@Anonymous7 #beta"], "closing a PM removes it from the other rooms' lists");
  // Undo and room settings buttons act on the active room.
  await evaluate(`${win(1)}.UI.chatDialog.hide(); ${win(1)}.UI.chatDialog.formHolder.stop(true, true);
    window.testPressed = [];
    for (const index of [0, 1]) {
      const w = ${win(0).replace("0", "index")};
      w.room.board.undo = () => window.testPressed.push(index + ":undo()");
      w.room.board.redo = () => window.testPressed.push(index + ":redo()");
      for (const id of ['executeUndoAction', 'executeRedoAction']) w.UI.bottombar.showButton(id);
    }`);
  const barState = () => evaluate(`(() => {
    const hidden = id => document.querySelector('#bottombar .bottombarButtons a[name=' + id + ']').style.display === 'none';
    return { undo: !hidden('undoButton'), manager: !hidden('roomManagerButton') };
  })()`);
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[0])");
  assert.deepEqual(await barState(), { undo: true, manager: false }, "first room's own buttons");
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[1])");
  assert.deepEqual(await barState(), { undo: false, manager: true }, "beta's privileges show while beta is active");
  const clickRoomButton = id => evaluate(`document.querySelector('#bottombar .bottombarButtons a[name=${id}]').click()`);
  await clickRoomButton("roomManagerButton");
  assert.equal(await evaluate(`${win(1)}.UI.roomManagerDialog.active && !${win(0)}.UI.roomManagerDialog.active`), true);
  const gotSettings = (index, command) => evaluate(`${win(index)}.testSocket.packets.some(p => p.command === '${command}' && p.action === 'Settings')`);
  await until(() => gotSettings(1, "ROOMGET"), "beta settings request", 2500);
  await evaluate(`${win(1)}.UI.roomManagerDialog.content.find('#applySettings')[0].click()`);
  await until(() => gotSettings(1, "ROOMSET"), "beta settings save", 2500);
  assert.equal(await gotSettings(0, "ROOMGET"), false);
  assert.equal(await gotSettings(0, "ROOMSET"), false);
  await evaluate(`${win(1)}.UI.roomManagerDialog.hide();
    ${win(1)}.room.setPrivileges({ ...${win(1)}.room.privileges, pundo: true });`);
  await until(async () => (await barState()).undo, "undo button follows beta's privilege change", 1000);
  await clickRoomButton("undoButton");
  assert.equal(await evaluate(`${win(1)}.UI.undoDialog.active && !${win(0)}.UI.undoDialog.active`), true);
  await evaluate(`${win(1)}.UI.undoDialog.hide()`);
  await clickRoomButton("executeUndoAction");
  await clickRoomButton("executeRedoAction");
  assert.deepEqual(await evaluate("window.testPressed"), ["1:undo()", "1:redo()"], "beta uses its own undo and redo history");
  await clickRoomButton("modsButton");
  await evaluate(`(() => {
    const mods = ${win(0)}.UI.modsDialog;
    mods.content.find('[data-subcontent="undo"]')[0].click();
    mods.content.find('#undoActionNow')[0].click();
    mods.content.find('#redoActionNow')[0].click();
    mods.hide();
  })()`);
  assert.deepEqual(await evaluate("window.testPressed"), ["1:undo()", "1:redo()", "1:undo()", "1:redo()"], "Step Back in Mods uses the active board's history");
  {
    // Theme menus: FlockMod's Theme menu lists the mod's themes and the mod's Preset menu lists
    // FlockMod's. Each switches "Use the mod's theme" to match. With it off, the mod's colours
    // follow the FlockMod theme in use (dark stays dark).
    const W = win(0);
    const saved = await evaluate(`JSON.stringify({ s: ${W}.modSettings.customDefaultStyles, p: ${W}.modSettings.palette, t: ${W}.UI.userPreferences.getProperty("theme", "dark") })`);
    const themeState = () => evaluate(`(() => { const w = ${W};
      const probe = w.document.createElement("div"); probe.style.cssText = "background: var(--fm-primary); color: var(--bs-body-bg)";
      w.document.body.append(probe); const cs = w.getComputedStyle(probe);
      const lum = c => { const p = (c.match(/[\\d.]+/g) || [255, 255, 255]).map(Number); return (p[0] + p[1] + p[2]) / 765; };
      const out = { on: w.modSettings.customDefaultStyles, pref: w.UI.userPreferences.getProperty("theme", "dark"),
        href: w.$("head link[name='currentTheme']").attr("href").slice(0, 60), fm: lum(cs.backgroundColor), bs: lum(cs.color) };
      probe.remove(); return out; })()`);
    // The D menu card and the Rank colours window follow FlockMod's theme with the mod's theme off;
    // the mod's own marks stay orange whatever the theme.
    const panels = () => evaluate(`(() => { const w = ${W}, d = w.document;
      const lum = c => { const p = (c.match(/[\\d.]+/g) || [255, 255, 255]).map(Number); return (p[0] + p[1] + p[2]) / 765; };
      const box = d.createElement("div"); box.innerHTML = '<div class="fm-set"><div class="fm-set-card">x</div></div><div class="dRankLegend">x</div>';
      d.body.append(box);
      const out = { card: lum(w.getComputedStyle(box.querySelector(".fm-set-card")).backgroundColor),
        legend: lum(w.getComputedStyle(box.querySelector(".dRankLegend")).backgroundColor) };
      box.remove(); return out; })()`);
    const brandMarks = () => evaluate(`(async () => { const w = ${W}, d = w.document;
      // Colour channels only: a disabled Add room draws its orange border at part alpha.
      const rgb = c => { const m = c.match(/^color\\(srgb ([\\d.]+) ([\\d.]+) ([\\d.]+)/);
        if (m) return "rgb(" + m.slice(1, 4).map(v => Math.round(v * 255)).join(", ") + ")";
        const p = c.match(/[\\d.]+/g); return p ? "rgb(" + p.slice(0, 3).join(", ") + ")" : c; };
      const col = (sel, prop) => { const e = d.querySelector(sel); return e ? rgb(w.getComputedStyle(e)[prop]) : "missing " + sel; };
      // The welcome screen is gone once in a room: a stand-in carries its class.
      const welcome = d.createElement("div"); welcome.className = "blockwelcome"; welcome.style.display = "none"; d.body.append(welcome);
      // The wordmark is a real element (.fmdWelcome) the page adds on the next mutation; the version stays on ::before.
      await new Promise(r => setTimeout(r, 50));
      const mark = welcome.querySelector(":scope > .fmdWelcome");
      const before = w.getComputedStyle(welcome, "::before");
      const wordmark = (mark ? JSON.stringify(mark.textContent) : "missing") + " " + before.content
        + " " + (mark ? rgb(w.getComputedStyle(mark.querySelector(".fmdD")).color) : "-") + " " + rgb(before.color) + " " + before.backgroundImage;
      welcome.remove();
      return { crown: col("a[name='modSettings'] i", "color"), D: col(".fmdWordmark .fmdD", "color"),
        add: col(".btn.flock-room-entry", "borderTopColor"), mirror: col(".btn.flock-mirror-entry", "borderTopColor"), wordmark }; })()`);
    const ORANGE = "rgb(255, 140, 66)";
    const checkBrand = async label => {
      const b = await brandMarks();
      assert.deepEqual({ crown: b.crown, D: b.D, add: b.add, mirror: b.mirror }, { crown: ORANGE, D: ORANGE, add: ORANGE, mirror: ORANGE },
        label + ": crown, D, Add room and Mirror are the mod's orange " + JSON.stringify(b));
      assert.match(b.wordmark, /^"flockmoD" "v\d[\d.]*" rgb\(255, 140, 66\) rgb\(255, 140, 66\) none$/, label + ": the welcome screen shows the orange flockmoD wordmark and version, with no gradient box behind the version " + b.wordmark);
    };
    // Start from FlockMod Dark so FlockMod's Apply has no sheet to swap (its loading screen waits
    // on a board sync this simulated room never finishes).
    await evaluate(`${W}.UI.userPreferences.setProperty("theme", "dark")`);
    await evaluate(`${W}.UI.dialogHandler.showDialog("config")`);
    const config = `${W}.UI.dialogHandler.dialogs.config`;
    await until(() => evaluate(`!!${config}?.content?.find('select[name="theme"] optgroup.fm-mod-themes option').length`), "mod themes in FlockMod's Theme menu", 8000);
    const groups = await evaluate(`${config}.content.find('select[name="theme"] optgroup').map((i, g) => g.label + ":" + g.children.length).get()`);
    assert.deepEqual(groups.map(g => g.split(":")[0]), ["FlockMod", "Mod themes"], "FlockMod's Theme menu has both groups: " + groups);
    await evaluate(`${config}.content.find('select[name="theme"]').val("dark"); ${config}.applySettings()`);
    await until(async () => { const s = await themeState(); return s.on === false && s.href.includes("themes/dark.css") && s.fm < 0.3 && s.bs < 0.3; },
      "FlockMod Dark from FlockMod's menu turns the mod's theme off and the mod's colours stay dark", 8000);
    let pn = await panels();
    assert.equal(pn.card < 0.3 && pn.legend < 0.3, true, "FlockMod Dark, mod theme off: D menu card and Rank colours window are dark " + JSON.stringify(pn));
    await checkBrand("FlockMod Dark, mod theme off");
    await evaluate(`${config}.content.find('select[name="theme"]').val("mod:pink-purple"); ${config}.applySettings()`);
    let s = await themeState();
    assert.equal(s.on && s.href.startsWith("data:") && s.pref === "dark", true, "a mod theme from FlockMod's menu turns the mod's theme on: " + JSON.stringify(s));
    assert.equal(await evaluate(`${W}.modSettings.palette.accent`), "#ff5fa8", "the picked mod preset is saved");
    await checkBrand("mod theme on (Pink Dark)");
    assert.equal(await evaluate(`${config}.content.find('select[name="theme"]').val()`), "mod:pink-purple", "FlockMod's menu shows the mod theme in use");
    await evaluate(`${config}.hide()`);
    // The mod's own Preset menu.
    await evaluate(`${W}.UI.dialogHandler.showDialog("modD")`);
    const mods = `${W}.UI.dialogHandler.dialogs.modD`;
    await until(() => evaluate(`!!${mods}?.form?.find('[data-subcontent="settings"]').length`), "mod menu opens", 5000);
    await evaluate(`${mods}.form.find('[data-subcontent="settings"]')[0].click()`);
    await until(() => evaluate(`!!${mods}.content.find("select[name='palette-preset'] option[value='fm:light']").length`), "FlockMod themes in the mod's Preset menu", 5000);
    await evaluate(`${mods}.content.find("select[name='palette-preset']").val("fm:light").trigger("change")`);
    assert.equal(await evaluate(`${mods}.content.find("input[name='custom-default-styles']").prop("checked")`), false, "a FlockMod theme unticks Use the mod's theme");
    await until(async () => { const t = await themeState(); return t.on === true && t.href.includes("themes/light.css") && t.fm > 0.6; },
      "previewing FlockMod Light from the mod menu shows light colours before Apply", 8000);
    await evaluate(`${mods}.content.find(".apply-button")[0].click()`);
    await until(async () => { const t = await themeState(); return t.on === false && t.pref === "light" && t.href.includes("themes/light.css"); }, "FlockMod Light applied from the mod menu", 8000);
    await until(async () => { const p = await panels(); return p.card > 0.6 && p.legend > 0.6; },
      "FlockMod Light, mod theme off: D menu card and Rank colours window are light", 8000);
    await checkBrand("FlockMod Light, mod theme off");
    await evaluate(`${mods}.content.find("select[name='palette-preset']").val("green-dark").trigger("change")`);
    assert.equal(await evaluate(`${mods}.content.find("input[name='custom-default-styles']").prop("checked")`), true, "a mod preset ticks Use the mod's theme");
    await evaluate(`${mods}.content.find(".apply-button")[0].click()`);
    s = await themeState();
    assert.equal(s.on && s.href.startsWith("data:"), true, "mod preset applied from the mod menu: " + JSON.stringify(s));
    await evaluate(`${mods}.hide()`);
    // Put the user's theme settings back as they were for the rest of the run.
    await evaluate(`(() => { const w = ${W}, o = JSON.parse(${JSON.stringify(saved)});
      w.UI.userPreferences.setProperty("theme", o.t); w.modSettings.customDefaultStyles = o.s; w.modSettings.palette = o.p;
      w.eval('mod.originalThemeHref = flockThemeHref(' + JSON.stringify(o.t) + ');' +
        (o.s !== false ? 'applyPaletteVars(modSettings.palette, true); mod.applyCustomDefaultTheme();'
          : 'mod.revertToOriginalTheme(); applyPaletteVars(modSettings.palette, false);')); })()`);
    // Changing FlockMod's theme shows its loading screen for a moment; it must clear by itself.
    await until(() => evaluate(`(() => { const el = ${W}.document.getElementById("loadingContainer");
      const cs = el && getComputedStyle(el);
      return !el || !el.getClientRects().length || cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0"; })()`),
      "FlockMod's loading screen clears after the theme change (pref " + JSON.parse(saved).t + ")", 6000);
  }
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[0])");
  await clickRoomButton("undoButton");
  assert.equal(await evaluate(`${win(0)}.UI.undoDialog.active && !${win(1)}.UI.undoDialog.active`), true);
  await evaluate(`${win(0)}.UI.undoDialog.hide()`);
  await clickRoomButton("executeUndoAction");
  assert.deepEqual(await evaluate("window.testPressed"), ["1:undo()", "1:redo()", "1:undo()", "1:redo()", "0:undo()"], "switching boards restores alpha's undo history");
  assert.deepEqual(await barState(), { undo: true, manager: false }, "first room's buttons come back");

  const mirrorFrame = 'document.querySelector(\'iframe[data-flock-room-frame="mirror"]\')';
  const mirrorMenu = "document.querySelector('.flock-mirror-menu')";
  const mirrorOpener = "document.querySelector('.flock-mirror-entry')";
  const showMirrorMenu = () => evaluate(`if (${mirrorMenu}.hidden) document.querySelector('.flock-mirror-entry').click()`);
  await evaluate(`
    flockRoomWorkspace.roomLimit = 4;
    flockRoomWorkspace.ensureWarm();
    flockRoomWorkspace.fitPlane();
    flockRoomWorkspace.select(flockRoomWorkspace.rooms[1]);
    window.testRequirePassword = true;
    window.testSavedSession = localStorage.getItem('fmod.session');
    localStorage.setItem('fmod.session', JSON.stringify({username:'Tester', token:'test-owner-token', rank:'RU'}));
    ${win(1)}.UI.sidebar.toolbar.select('selection');
    ${win(1)}.room.myself.surface.setBrushOption('selectiontype', false);
    ${win(1)}.room.myself.surface.setBrushOption('selectionmode', false);
  `);
  await showMirrorMenu();
  assert.equal(await evaluate(`${mirrorMenu}.querySelector('[name=mirror-mode]').value`), 'y', 'Flip Y is the default direction');
  assert.deepEqual(await evaluate(`Array.from(${mirrorMenu}.querySelectorAll('select[name=mirror-mode] option'), o => o.value)`), ['x', 'y', 'both'], 'the mode dropdown');
  await evaluate(`(() => { const m = ${mirrorMenu}.querySelector('[name=mirror-mode]'); m.value = 'x'; m.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('mod_settings')).mirrorMode"), 'x', 'the dropdown saves the mode');
  assert.equal(await evaluate(`${mirrorMenu}.dataset.state`), 'armed', 'pressing Mirror with nothing selected waits for a selection');
  assert.match(await evaluate("document.querySelector('.flock-mirror-status').textContent"), /drag a box/i, 'the panel says to drag a box');
  await evaluate("document.querySelector('.flock-mirror-entry').click()");
  const selectionPoint = await evaluate(`(() => {
    const board = ${win(1)}.UI.boardContainer[0];
    const bounds = board.getBoundingClientRect();
    for (let y = Math.max(72, Math.ceil(bounds.top + 12)); y < Math.min(innerHeight, bounds.bottom) - 48; y += 12) {
      for (let x = Math.max(12, Math.ceil(bounds.left + 12)); x < Math.min(innerWidth, bounds.right) - 64; x += 12) {
        if (board.contains(document.elementFromPoint(x, y)) && board.contains(document.elementFromPoint(x + 54, y + 36))) return { x, y };
      }
    }
    return null;
  })()`);
  assert.ok(selectionPoint, 'beta has room for a rectangular selection: ' + await evaluate(`(() => {
    const r = ${win(1)}.UI.boardContainer[0].getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return JSON.stringify({ r: [r.left, r.top, r.width, r.height], hit: hit && hit.outerHTML.slice(0, 160) }); })()`));
  const selectionEnd = { x: selectionPoint.x + 54, y: selectionPoint.y + 36 };
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...selectionPoint });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...selectionPoint, button: "left", buttons: 1, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...selectionEnd, button: "left", buttons: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...selectionEnd, button: "left", clickCount: 1 });
  const selectionToolbar = `${win(1)}.UI.selectionToolbar`;
  await until(() => evaluate(`${selectionToolbar}.visible()`), "Mirror selection toolbar", 3000);
  const selection = await evaluate(`(() => {
    const {start, end} = ${win(1)}.room.myself.surface.brushHandler.brush;
    return { left: Math.min(start.x, end.x), top: Math.min(start.y, end.y), right: Math.max(start.x, end.x), bottom: Math.max(start.y, end.y) };
  })()`);
  await until(() => evaluate("Boolean(flockRoomWorkspace.warm?.client?.socket?.negotiated && flockRoomWorkspace.warm.client.ui.loginDialog.active)"), "idle lobby client before Mirror", 10000);
  assert.equal(await evaluate("flockRoomWorkspace.warm.client.socket.packets?.some?.(p => p.option === 'RESUME') ?? flockRoomWorkspace.warm.frame.contentWindow.testSocket.packets.some(p => p.option === 'RESUME')"), false, 'an idle background client stays signed out');
  assert.equal(await evaluate("(() => { const w = flockRoomWorkspace.warm; w.resumed = true; const taken = flockRoomWorkspace.takeWarm(); w.resumed = false; return taken; })()"), null, 'a signed-in background client is never used as the guest');
  await evaluate("window.testIdleFrame = flockRoomWorkspace.warm.frame");
  await evaluate(`${selectionToolbar}.toolbar[0].querySelector('a[name=mirror]').click()`);
  try {
    await until(() => evaluate(`${mirrorFrame}?.contentWindow.room?.myself?.username === '.2'`), "mirror guest joins beta", 10000);
  } catch (error) {
    console.error(await evaluate(`({ idle: testIdleFrame.contentWindow.testSocket.packets.map(p => p.command + ':' + (p.option || p.action || '') + ':' + (p.username || '')).slice(-8), room: testIdleFrame.contentWindow.room?.name, me: testIdleFrame.contentWindow.room?.myself?.username, errs: testIdleFrame.contentWindow.__errs,
      status: document.querySelector('.flock-mirror-status').textContent,
      errors: ${mirrorFrame}?.contentWindow.__chatOnlyErrors, packets: window.testMirrorSocket?.packets.map(p => p.command + ':' + (p.option || p.action || '')) })`));
    throw error;
  }
  assert.deepEqual(await evaluate(`(() => {
    const frame = ${mirrorFrame};
    const enter = testMirrorSocket.packets.find(p => p.command === 'LOBBY' && p.option === 'ENTER');
    return { hidden: getComputedStyle(frame).visibility === 'hidden' || frame.getBoundingClientRect().width === 0,
      reused: frame === testIdleFrame, quiet: frame.contentWindow.flockMirrorGuest === true && frame.contentWindow.UI.hasBoard() === false,
      username: enter.username, room: enter.room, password: enter.roompwd,
      noResume: !testMirrorSocket.packets.some(p => p.option === 'RESUME'),
      rooms: flockRoomWorkspace.rooms.map(s => s.name), boards: flockRoomWorkspace.boards.children.length,
      addDisabled: flockRoomWorkspace.add.disabled,
      overlayOnBeta: ${win(1)}.UI.boardContainer[0].querySelector('.flock-mirror-outline')?.getBoundingClientRect().width > 0,
      deselected: !${selectionToolbar}.visible() };
  })()`), { hidden: true, reused: true, quiet: true, username: '.', room: 'beta', password: 'beta-test', noResume: true,
    rooms: ['alpha', 'beta', 'gamma'], boards: 3, addDisabled: true, overlayOnBeta: true, deselected: true });
  await until(() => evaluate(`Boolean(${win(1)}.room.users['.2'])`), "server announcement for mirror guest", 3000);
  if (process.env.FLOCK_SHOTS) {
    // Optional screenshots of the topbar buttons for a visual check.
    const shoot = async (name) => {
      const box = await evaluate(`(() => { const r = document.querySelector('.flock-mirror-entry').closest('ul, nav, #topbar').getBoundingClientRect(); return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.min(innerWidth, r.width), height: r.height }; })()`);
      const { data } = await cdp("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 2 } });
      fs.writeFileSync(path.join(process.env.FLOCK_SHOTS, name + ".png"), Buffer.from(data, "base64"));
    };
    await shoot("mirror-on");
    await evaluate("document.querySelector('.flock-mirror-entry').dataset.state = 'joining'; document.querySelector('.flock-mirror-entry').textContent = 'Mirror joining…'");
    await shoot("mirror-joining");
    await evaluate("document.querySelector('.flock-mirror-entry').dataset.state = 'failed'; document.querySelector('.flock-mirror-entry').textContent = 'Mirror failed'");
    await shoot("mirror-failed");
    await evaluate("document.querySelector('.flock-mirror-entry').dataset.state = 'off'; document.querySelector('.flock-mirror-entry').textContent = 'Mirror'; flockRoomWorkspace.add.disabled = false");
    await shoot("mirror-off");
    // The area outline while the guest joins, as a full view.
    await evaluate(`(() => { const o = ${win(1)}.UI.boardContainer[0].querySelector('.flock-mirror-outline'); if (o) o.dataset.state = 'joining'; })()`);
    await delay(300);
    const full = await cdp("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(process.env.FLOCK_SHOTS, "outline-joining.png"), Buffer.from(full.data, "base64"));
    await evaluate(`(() => { const o = ${win(1)}.UI.boardContainer[0].querySelector('.flock-mirror-outline'); if (o) o.dataset.state = 'on'; })()`);
    await evaluate("flockRoomWorkspace.mirror.render(); flockRoomWorkspace.render()");
  }

  const sourceX = (3 * selection.left + selection.right) / 4;
  const sourceY = (2 * selection.top + selection.bottom) / 3;
  const mirrorOnlyX = (7 * selection.left + selection.right) / 8;
  const outsideX = selection.left - 12;
  assert.ok(outsideX >= 0, 'the outside sample must be on the board');
  const samplePixel = x => evaluate(`(() => {
    const room = ${win(1)}.room;
    const layer = room.myself.surface.currentLayer;
    return Array.from(room.board.getContext(layer).getImageData(${Math.floor(x)}, ${Math.floor(sourceY)}, 1, 1).data);
  })()`);
  const before = await samplePixel(mirrorOnlyX);
  const outsideBefore = await samplePixel(outsideX);
  await evaluate("window.testMirrorEchoQueue = []");
  await evaluate(`(() => {
    const w = ${win(1)};
    w.UI.sidebar.toolbar.select('pen');
    w.room.myself.surface.setColor('#334477');
    w.room.myself.surface.setBrushOption('size', 7);
    w.room.myself.surface.penDown(${sourceX}, ${sourceY});
    w.room.myself.surface.penMove(${(selection.left + selection.right) / 2}, ${sourceY});
    w.room.myself.surface.penMove(${selection.right + 12}, ${sourceY});
    w.room.myself.surface.penUp(${selection.right + 12}, ${sourceY});
  })()`);
  const mirrorPoints = "testMirrorSocket.packets.filter(p => p.command === 'BC' && ['Pd', 'Pm', 'Pu'].includes(p.action))";
  await until(() => evaluate(`${mirrorPoints}.some(p => p.action === 'Pu')`), "clipped strokes on the mirror socket", 4000);
  assert.deepEqual(await samplePixel(mirrorOnlyX), before, 'the mirror stroke waits for the server echo');
  await evaluate(`for (const packet of testMirrorEchoQueue) ${win(1)}.testSocket.emit(packet); window.testMirrorEchoQueue = null`);
  await until(async () => (await samplePixel(mirrorOnlyX)).some((value, i) => value !== before[i]), "mirror echo paints the board", 4000);
  assert.deepEqual(await samplePixel(outsideX), outsideBefore, 'the board stays unchanged past the clipped edge and brush radius');
  const relayed = await evaluate(mirrorPoints);
  const start = relayed.find(p => p.action === 'Pd');
  const end = relayed.find(p => p.action === 'Pu');
  assert.ok(Math.abs(start.x - (selection.left + selection.right - sourceX)) < 0.05, JSON.stringify(relayed));
  assert.ok(Math.abs(start.y - sourceY) < 0.05 && Math.abs(end.x - selection.left) < 0.05, JSON.stringify(relayed));
  assert.ok(relayed.every(p => p.x >= selection.left - 0.05 && p.x <= selection.right + 0.05));
  assert.equal(await evaluate("testMirrorSocket.packets.some(p => p.command === 'BC' && p.action === 'Cch' && p.color.toLowerCase() === '#334477')"), true, 'mirror brush color');
  assert.equal(await evaluate("testMirrorSocket.packets.some(p => p.command === 'BC' && p.action === 'Bop' && p.option === 'size' && Number(p.value) === 7)"), true, 'mirror brush size');

  await evaluate(`
    flockRoomWorkspace.select(flockRoomWorkspace.rooms[0]);
    room.myself.surface.setBrush('pen');
    room.myself.surface.penDown(${sourceX}, ${sourceY});
    room.myself.surface.penUp(${sourceX}, ${sourceY});
    ${win(1)}.testSocket.emit({ command:'BC', action:'Pd', from:'user_beta', x:${sourceX}, y:${sourceY} });
    ${win(1)}.testSocket.emit({ command:'BC', action:'Pu', from:'user_beta', x:${sourceX}, y:${sourceY} });
  `);
  await until(() => evaluate(`testSocket.packets.some(p => p.command === 'BC' && p.action === 'Pd' && Math.abs(p.x - ${sourceX}) < 0.05)`), "source stroke in another room", 3000);
  assert.equal(await evaluate(`${mirrorPoints}.length`), relayed.length, 'mirror skips other rooms and remote strokes');

  // 13.5.12 custom brush: the guest draws with your own tip, its options and the pen's tilt, so
  // its dab is the mirror image of yours. One dab each, compared by the shape of the pixels it
  // changed; the board is put back afterwards.
  const customDab = await evaluate(`(async () => {
    const w = ${win(1)};
    const room = w.room, surface = room.myself.surface;
    const layer = surface.currentLayer;
    const tipCanvas = document.createElement('canvas');
    tipCanvas.width = tipCanvas.height = 40;
    const tipContext = tipCanvas.getContext('2d');
    tipContext.fillStyle = '#000';
    tipContext.fillRect(4, 4, 32, 32);
    const tip = tipCanvas.toDataURL('image/png');
    w.UI.sidebar.toolbar.select('custom');
    surface.setColor('#202060');
    const left = ${selection.left}, right = ${selection.right}, top = ${selection.top}, bottom = ${selection.bottom};
    const size = Math.max(10, Math.round(Math.min((right - left) / 3.5, (bottom - top) * 0.35)));
    const ctx = room.board.getContext(layer);
    const saved = { x: Math.max(0, Math.floor(left - size)), y: Math.max(0, Math.floor(top - size)) };
    saved.image = ctx.getImageData(saved.x, saved.y, Math.ceil(right - left + 2 * size), Math.ceil(bottom - top + 2 * size));
    w.testDabSaved = saved;
    for (const [option, value] of [['image', tip], ['size', size], ['alpha', 100], ['pressure', [false, 1]], ['randomrotation', false],
      ['direction', 'tilt'], ['angle', 15], ['tiltroundness', 100], ['sizejitter', 0], ['anglejitter', 0], ['scatter', 0], ['flow', 100], ['hardness', 100]]) {
      surface.setBrushOption(option, value);
    }
    const brush = surface.brushHandler.brush;
    for (let i = 0; i < 50 && (!brush.brushImage || brush.awaitingImage); i++) await new Promise(r => setTimeout(r, 20));
    const x = Math.round(left + (right - left) / 4), y = Math.round((top + bottom) / 2);
    surface.setPose({ l: 0.5, a: 30, w: null });
    surface.penDown(x, y);
    surface.penUp(x, y);
    surface.setPose(null);
    return { layer, x, y, size, tip, mirrorX: left + right - x };
  })()`);
  assert.ok(!customDab.error, JSON.stringify(customDab));
  await until(() => evaluate(`testMirrorSocket.packets.some(p => p.command === 'BC' && p.action === 'Pu' && Math.abs(p.x - ${customDab.mirrorX}) < 0.05)`), "custom brush dab on the mirror socket", 4000);
  const guestSent = await evaluate(`(() => {
    const sent = testMirrorSocket.packets.filter(p => p.command === 'BC');
    const options = {};
    for (const p of sent) if (p.action === 'Bop') options[p.option] = p.value;
    return { brush: sent.filter(p => p.action === 'Bch').at(-1)?.brush, options, down: sent.filter(p => p.action === 'Pd').at(-1) };
  })()`);
  assert.equal(guestSent.brush, 'custom', 'the guest switches to the custom brush');
  assert.equal(guestSent.options.image, customDab.tip, "the guest gets the user's own tip image");
  assert.deepEqual([guestSent.options.tiltroundness, guestSent.options.direction, guestSent.options.size], [100, 'tilt', customDab.size], 'the guest gets the custom brush options');
  assert.deepEqual([guestSent.down.tl, guestSent.down.ta], [0.5, 150], "the guest's pen down carries the mirrored tilt: " + JSON.stringify(guestSent.down));
  assert.equal(guestSent.options.angle, 345, 'the tip angle turns the other way');
  const dabShape = async (cx) => evaluate(`(() => {
    const w = ${win(1)};
    const saved = w.testDabSaved;
    const r = Math.ceil(${customDab.size} * 0.75);
    const cx = ${cx}, cy = ${customDab.y};
    const x0 = Math.floor(cx - r), y0 = Math.floor(cy - r), n = 2 * r + 1;
    const data = w.room.board.getContext(${customDab.layer}).getImageData(x0, y0, n, n).data;
    const before = saved.image;
    let m = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = ((y0 + j - saved.y) * before.width + (x0 + i - saved.x)) * 4;
      if ([0, 1, 2, 3].every(c => data[(j * n + i) * 4 + c] === before.data[k + c])) continue;
      const a = 1;
      const x = x0 + i + 0.5 - cx, y = y0 + j + 0.5 - cy;
      m += a; sx += a * x; sy += a * y; sxx += a * x * x; syy += a * y * y; sxy += a * x * y;
    }
    if (!m) return { m };
    const mx = sx / m, my = sy / m;
    return { m, xx: sxx / m - mx * mx, yy: syy / m - my * my, xy: sxy / m - mx * my };
  })()`);
  const own = await dabShape(customDab.x);
  const guestDab = await until(async () => {
    const shape = await dabShape(customDab.mirrorX);
    return shape.m > 0 && shape;
  }, "the guest's custom brush dab on the board", 4000);
  const dabReport = JSON.stringify({ own, guest: guestDab });
  // A 45 degree square squashed by the tilt: a long, slanted shape.
  assert.ok(Math.abs(own.xy) > 0.1 * (own.xx + own.yy), "the user's dab is slanted: " + dabReport);
  assert.ok(Math.abs(guestDab.m - own.m) < 0.15 * own.m, "the guest's dab has the same area: " + dabReport);
  assert.ok(Math.abs(guestDab.xy + own.xy) < 0.2 * Math.abs(own.xy), "the guest's dab slants the mirrored way: " + dabReport);
  assert.ok(Math.abs(guestDab.xx - own.xx) < 0.2 * own.xx && Math.abs(guestDab.yy - own.yy) < 0.2 * own.yy, "the guest's dab has the same proportions: " + dabReport);
  await evaluate(`(() => {
    const w = ${win(1)};
    w.room.board.getContext(${customDab.layer}).putImageData(w.testDabSaved.image, w.testDabSaved.x, w.testDabSaved.y);
    delete w.testDabSaved;
    w.UI.sidebar.toolbar.select('pen');
  })()`);

  const boardWidth = selection.right - selection.left;
  const boardHeight = selection.bottom - selection.top;
  const bx = f => Math.round(selection.left + f * boardWidth);
  const by = f => Math.round(selection.top + f * boardHeight);
  const betaWindow = win(1);
  const layerPixel = (x, y) => evaluate(`Array.from(${betaWindow}.room.board.getContext(0).getImageData(${x}, ${y}, 1, 1).data)`);
  const selectRect = (x, y, right, bottom) => evaluate(`(() => {
    const w = ${betaWindow};
    w.UI.sidebar.toolbar.select('selection');
    const surface = w.room.myself.surface;
    surface.setBrushOption('selectiontype', false);
    surface.setBrushOption('selectionmode', false);
    surface.penDown(${x}, ${y});
    surface.penMove(${right}, ${bottom});
    surface.penUp(${right}, ${bottom});
  })()`);
  const selectionAction = action => evaluate(`${selectionToolbar}.toolbar[0].querySelector('a[name=${action}]').click()`);
  const setPixelRegion = (x, y, w, h, rgba) => evaluate(`(() => {
    const ctx = ${betaWindow}.room.board.getContext(0);
    const image = ctx.createImageData(${w}, ${h});
    for (let i = 0; i < image.data.length; i += 4) image.data.set(${JSON.stringify(rgba)}, i);
    ctx.putImageData(image, ${x}, ${y});
  })()`);
  const clearPixel = await evaluate(`(() => {
    const room = ${betaWindow}.room;
    if (room.bottomTransparency) return [0, 0, 0, 0];
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = room.board.backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data);
  })()`);
  const waitForPixel = (x, y, expected, label) =>
    until(async () => JSON.stringify(await layerPixel(x, y)) === JSON.stringify(expected), label, 5000).catch(async error => {
      console.error(label, "pixel", await layerPixel(x, y), "expected", expected, await evaluate(`({
        undoHistory: ${betaWindow}.UI.undoHistoryEnabled, uploader: ${betaWindow}.UI.uploader.isVisible(),
        guest: testMirrorSocket.packets.slice(-12).map(p => p.command + ':' + (p.action || '') + (p.ttype ? ':' + p.ttype : '') + (p.firstPart ? ':first' : '') + (p.chunk ? ':chunk' : '')),
        sent: ${betaWindow}.testSocket.packets.slice(-12).map(p => p.command + ':' + (p.action || '') + (p.parameters?.action ? ':' + p.parameters.action : '') + (p.firstPart ? ':first' : '') + (p.chunk ? ':chunk' : '')) })`));
      throw error;
    });
  const orange = [228, 122, 53, 255];
  const violet = [121, 43, 137, 255];
  const sentFromGuest = "testMirrorSocket.packets.filter(p => p.command === 'IMG' || p.command === 'BC' && p.action === 'Brp').length";
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[1])");
  await setPixelRegion(bx(.85), by(.14), 2, 2, clearPixel);
  await setPixelRegion(bx(1.08), by(.14), 2, 2, violet);
  await selectRect(bx(-.18), by(.06), bx(.24), by(.24));
  await evaluate(`${betaWindow}.room.myself.surface.setColor('#e47a35')`);
  await selectionAction("fill");
  await waitForPixel(bx(.85), by(.14), orange, "overlapping selection fill paints reflected pixels");
  assert.deepEqual(await layerPixel(bx(1.08), by(.14)), violet, 'mirrored fill clips at the right edge');
  await selectRect(bx(-.18), by(.06), bx(.24), by(.24));
  await selectionAction("clear");
  await waitForPixel(bx(.85), by(.14), clearPixel, "overlapping selection clear erases reflected pixels");
  assert.deepEqual(await layerPixel(bx(1.08), by(.14)), violet, 'mirrored clear leaves pixels beyond the overlap alone');

  const moveTop = by(.37);
  const moveBottom = by(.61);
  const moveLeft = bx(-.13);
  const moveRight = bx(.14);
  const moveY = by(.49);
  const destinationY = by(.74);
  const destinationSampleY = by(.85);
  const originalMirrorPixel = [49, 134, 94, 255];
  await setPixelRegion(moveLeft, moveTop, moveRight - moveLeft, moveBottom - moveTop, orange);
  await setPixelRegion(bx(.93), moveY, 2, 2, originalMirrorPixel);
  await setPixelRegion(bx(.05), destinationSampleY, 2, 2, clearPixel);
  await setPixelRegion(bx(-.07), destinationSampleY, 2, 2, violet);
  const confirmMove = action => evaluate(`${betaWindow}.UI.uploader.selectionToolbar.toolbar[0].querySelector('a[name=${action}]').click()`);
  const openMove = async () => {
    await selectRect(moveLeft, moveTop, moveRight, moveBottom);
    await selectionAction("move");
    await until(() => evaluate(`${betaWindow}.UI.uploader.isVisible()`), "selection move preview", 4000);
    await evaluate(`${betaWindow}.UI.uploader.moveImage(${bx(.86)}, ${destinationY})`);
  };
  const beforeCancel = await evaluate(sentFromGuest);
  await openMove();
  await confirmMove("cancel");
  await waitForPixel(bx(.05), moveY, orange, "canceled move restores its source pixels");
  assert.equal(await evaluate(sentFromGuest), beforeCancel, 'a canceled move does not send a mirror edit');
  assert.deepEqual(await layerPixel(bx(.93), moveY), originalMirrorPixel, 'the canceled move leaves the reflected origin untouched');
  assert.deepEqual(await layerPixel(bx(.05), destinationSampleY), clearPixel, 'the canceled move leaves the reflected destination untouched');
  await openMove();
  assert.deepEqual(await layerPixel(bx(.93), moveY), originalMirrorPixel, 'an unconfirmed move leaves the reflected origin untouched');
  await confirmMove("confirm");
  await waitForPixel(bx(.93), moveY, clearPixel, "confirmed move clears its reflected origin");
  await waitForPixel(bx(.05), destinationSampleY, orange, "confirmed move paints its reflected destination");
  assert.deepEqual(await layerPixel(bx(-.07), destinationSampleY), violet, 'the mirrored destination is clipped independently of the origin');
  assert.equal(await evaluate("testMirrorSocket.packets.some(p => p.command === 'IMG' && p.ttype === 'selection' && p.chunk)"), true, 'confirmed move uses the guest selection transfer');

  // A lasso crossing the area's left edge: its reflection fills only inside
  // the lasso, not the rest of its bounding box.
  const lassoY = by(.55);
  await setPixelRegion(bx(.9), lassoY, 2, 2, clearPixel);
  await setPixelRegion(bx(.6), lassoY, 2, 2, clearPixel);
  await evaluate(`(() => {
    const w = ${betaWindow};
    w.UI.sidebar.toolbar.select('selection');
    const surface = w.room.myself.surface;
    surface.setBrushOption('selectionmode', false);
    surface.setBrushOption('selectiontype', true);
    surface.penDown(${bx(-.15)}, ${by(.4)});
    surface.penMove(${bx(.45)}, ${by(.4)});
    surface.penMove(${bx(-.15)}, ${by(.99)});
    surface.penUp(${bx(-.15)}, ${by(.99)});
    surface.setColor('#e47a35');
  })()`);
  await selectionAction("fill");
  await waitForPixel(bx(.9), lassoY, orange, "mirrored lasso fill paints inside the reflected lasso");
  assert.deepEqual(await layerPixel(bx(.6), lassoY), clearPixel, 'mirrored lasso fill stays inside the lasso');
  await evaluate(`${betaWindow}.room.myself.surface.setBrushOption('selectiontype', false)`);

  // The server refuses the guest's upload: its first part is never
  // acknowledged, so the guest must not clear the reflected origin either.
  const rejectedMarker = [17, 92, 160, 255];
  await setPixelRegion(moveLeft, moveTop, moveRight - moveLeft, moveBottom - moveTop, orange);
  await setPixelRegion(bx(.93), moveY, 2, 2, rejectedMarker);
  await setPixelRegion(bx(.9), by(.8), 2, 2, violet);
  const guestUploads = "testMirrorSocket.packets.filter(p => p.command === 'IMG' && p.firstPart).length";
  const uploadsBefore = await evaluate(guestUploads);
  await evaluate("window.testRejectMirrorUpload = true");
  await openMove();
  await confirmMove("confirm");
  await waitForPixel(bx(.9), by(.8), orange, "the source's own move still lands");
  await until(() => evaluate(`${guestUploads} > ${uploadsBefore}`), "guest offers its mirrored upload", 4000);
  await delay(800);
  assert.deepEqual(await layerPixel(bx(.93), moveY), rejectedMarker, 'a rejected guest upload leaves the reflected origin alone');
  const lastUpload = await evaluate("testMirrorSocket.packets.filter(p => p.command === 'IMG' && p.firstPart).at(-1).timestamp");
  assert.equal(await evaluate(`testMirrorSocket.packets.some(p => p.command === 'IMG' && p.chunk && p.timestamp === ${lastUpload})`), false, 'a rejected guest upload sends no pixels');
  await evaluate("window.testRejectMirrorUpload = false");

  await showMirrorMenu();
  const setMirrorControl = (name, value) => evaluate(`(() => {
    const control = ${mirrorMenu}.querySelector('[name=${name}]');
    control.value = ${JSON.stringify(String(value))};
    control.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  assert.equal(await evaluate(`${mirrorMenu}.querySelector('.flock-mirror-advanced').open`), false, 'advanced mirror controls start collapsed');
  await evaluate(`${mirrorMenu}.querySelector('.flock-mirror-advanced summary').click()`);
  assert.equal(await evaluate(`${mirrorMenu}.querySelector('.flock-mirror-advanced').open`), true);
  assert.equal(await evaluate(`${mirrorMenu}.querySelector('[name=mirror-source] option[value=user_beta]') !== null`), true, 'users in the current room can be copied');
  assert.equal(await evaluate(`${mirrorMenu}.querySelector('[name=mirror-source] option[value=".2"]') === null`), true, 'the mirror guest cannot copy itself');
  await setMirrorControl("mirror-extent", "board");
  await setMirrorControl("mirror-source", "user_beta");
  await setMirrorControl("mirror-mode", "x");
  await setMirrorControl("mirror-extent", "board");
  await setMirrorControl("mirror-offset-x", 10);
  await setMirrorControl("mirror-offset-y", -5);
  const betaSize = await evaluate(`({ w: ${betaWindow}.room.board.canvasWidth, h: ${betaWindow}.room.board.canvasHeight })`);
  const offsetX = Math.round(0.10 * betaSize.w);
  const offsetY = Math.round(-0.05 * betaSize.h);
  assert.deepEqual(await evaluate(`(() => { const o = document.querySelector('.flock-mirror-outline').style; return [o.getPropertyValue('--flock-axis-dx'), o.getPropertyValue('--flock-axis-dy')]; })()`),
    [offsetX / 2 + 'px', offsetY / 2 + 'px'], 'the mirror line moves by half the offset');
  assert.equal(await evaluate(`${mirrorMenu}.querySelector('[name=mirror-offset-x]').closest('label')?.textContent.includes('%') ?? ${mirrorMenu}.textContent.includes('X %')`), true, 'offsets are labelled as percentages');
  await evaluate(`${mirrorMenu}.querySelector('[name=mirror-close]').click()`);
  assert.equal(await evaluate(`${mirrorMenu}.hidden && Boolean(${mirrorFrame})`), true, 'collapsing the panel keeps the mirror connected');
  await evaluate(`${mirrorOpener}.focus(); ${mirrorOpener}.click()`);
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  assert.equal(await evaluate(`${mirrorMenu}.hidden && document.activeElement === ${mirrorOpener}`), true, 'Escape closes the menu and returns focus to the opener');
  const remoteX = bx(.41);
  const remoteY = by(.43);
  await evaluate(`(() => {
    const socket = ${betaWindow}.testSocket;
    const from = "user_beta";
    // Native text entry: a first click starts typing, the next places the text.
    socket.emit({ command: "BC", action: "Bch", brush: "text", from });
    socket.emit({ command: "BC", action: "Pd", x: ${remoteX}, y: ${remoteY}, from });
    socket.emit({ command: "BC", action: "Pu", x: ${remoteX}, y: ${remoteY}, from });
    socket.emit({ command: "BC", action: "Kp", key: 71, from });
    socket.emit({ command: "BC", action: "Pd", x: ${remoteX}, y: ${remoteY}, from });
    socket.emit({ command: "BC", action: "Pu", x: ${remoteX}, y: ${remoteY}, from });
  })()`);
  // Text is never mirrored. A pen stroke after it proves the offsets still apply.
  await evaluate(`(() => {
    const socket = ${betaWindow}.testSocket;
    const from = "user_beta";
    socket.emit({ command: "BC", action: "Bch", brush: "pen", from });
    socket.emit({ command: "BC", action: "Pd", x: ${remoteX}, y: ${remoteY}, from });
    socket.emit({ command: "BC", action: "Pu", x: ${remoteX}, y: ${remoteY}, from });
  })()`);
  await until(() => evaluate(`testMirrorSocket.packets.some(p => p.action === 'Pd' && Math.abs(p.x - ${betaSize.w - remoteX + offsetX}) < 0.05 && p.y === ${remoteY + offsetY})`), "user-selected strokes and signed percentage offsets", 4000);
  assert.equal(await evaluate(`testMirrorSocket.packets.some(p => p.action === 'Kp' && p.key === 71)`), false, 'text is not mirrored');

  await showMirrorMenu();
  await setMirrorControl("mirror-offset-x", 0);
  await setMirrorControl("mirror-offset-y", 0);
  await setMirrorControl("mirror-source", "");
  await setMirrorControl("mirror-mode", "x");
  // Whole board, turned on from scratch with nothing selected.
  await evaluate(`${mirrorMenu}.querySelector('[name=mirror-toggle]').click()`);
  assert.equal(await evaluate("Boolean(flockRoomWorkspace.mirror.slot)"), false, 'Mirror turns off');
  const joiningUi = await evaluate(`(() => {
    ${mirrorMenu}.querySelector('[name=mirror-toggle]').click();
    const outline = document.querySelector('.flock-mirror-outline') || ${betaWindow}.document.querySelector('.flock-mirror-outline');
    const label = outline?.querySelector('.flock-mirror-joining');
    return { state: outline?.dataset.state, label: label && getComputedStyle(label).display,
      button: document.querySelector('.flock-mirror-entry').classList.contains('flock-room-loading') };
  })()`);
  assert.deepEqual(joiningUi, { state: "joining", label: "block", button: true }, 'Mirror shows it is loading while the guest joins');
  await until(() => evaluate(`${mirrorFrame}?.contentWindow.room?.myself?.username === '.2' || flockRoomWorkspace.mirror.slot?.connected`), "whole-board mirror turns on without a selection", 10000);
  await until(() => evaluate(`(() => {
    const outline = flockRoomWorkspace.mirror.slot?.outline;
    return outline?.dataset.state === 'on' && getComputedStyle(outline.querySelector('.flock-mirror-joining')).display === 'none' &&
      !document.querySelector('.flock-mirror-entry').classList.contains('flock-room-loading');
  })()`), "Mirror stops loading once the guest is in", 3000);
  const wholeBefore = await evaluate(`${mirrorPoints}.length`);
  await evaluate(`(() => {
    const w = ${betaWindow};
    w.UI.sidebar.toolbar.select('pen');
    const s = w.room.myself.surface;
    s.penDown(${bx(.2)}, ${by(.3)}); s.penMove(${bx(.3)}, ${by(.35)}); s.penUp(${bx(.3)}, ${by(.35)});
  })()`);
  await until(() => evaluate(`${mirrorPoints}.slice(${wholeBefore}).some(p => p.action === 'Pu')`), "whole-board stroke on the guest", 4000);
  // Without Step Back, the mirrored stroke shows on your board while you are
  // still drawing, before pen up.
  {
    const width = await evaluate(`${betaWindow}.room.board.canvasWidth`);
    const x = Math.round(width - bx(.25));
    const y = Math.round(by(.85));
    const before = await layerPixel(x, y);
    await evaluate(`(() => {
      const w = ${betaWindow};
      w.UI.undoHistoryEnabled = false;
      w.room.myself.frameBuffer.defaultBlockMessages = false;
      w.UI.sidebar.toolbar.select('pen');
      const s = w.room.myself.surface;
      s.setBrushOption('size', 9);
      s.penDown(${bx(.2)}, ${by(.85)});
      s.penMove(${bx(.3)}, ${by(.85)});
    })()`);
    await until(async () =>
      await evaluate(`(() => { const u = ${betaWindow}.room.users['.2']; const c = u?.surface?.slate?.canvas?.[0]; return Boolean(c && c.isConnected && getComputedStyle(c).display !== 'none' && c.getContext('2d').getImageData(${x}, ${y}, 1, 1).data[3]); })()`),
      "mirrored stroke shows before pen up", 3000);
    await evaluate(`${betaWindow}.room.myself.surface.penUp(${bx(.3)}, ${by(.85)})`);
  }
  // Step Back holds your strokes from the server until commit, but the guest
  // copies them live as you draw, and the commit doesn't send a second copy.
  {
    const guestBefore = await evaluate(`${mirrorPoints}.length`);
    const width = await evaluate(`${betaWindow}.room.board.canvasWidth`);
    const sentBefore = await evaluate(`${betaWindow}.testSocket.packets.length`);
    const stepBack = await evaluate(`(() => {
      const w = ${betaWindow};
      w.UI.undoHistoryEnabled = true;
      w.room.myself.frameBuffer.defaultBlockMessages = true;
      w.UI.sidebar.toolbar.select('pen');
      const s = w.room.myself.surface;
      s.setBrushOption('size', 9);
      s.penDown(${bx(.2)}, ${by(.5)});
      s.penMove(${bx(.3)}, ${by(.55)});
      return { undo: w.room.board.undoStack.length };
    })()`);
    await until(() => evaluate(`(() => {
      const all = ${mirrorPoints}.slice(${guestBefore});
      const points = all.slice(all.findIndex(p => p.action === 'Pd'));
      return all.some(p => p.action === 'Pd') && points.some(p => p.action === 'Pm') && !points.some(p => p.action === 'Pu');
    })()`), "guest copies a held stroke before pen up", 3000).catch(async error => {
      console.error(await evaluate(`({ guest: ${mirrorPoints}.slice(${guestBefore}), slot: Boolean(flockRoomWorkspace.mirror.slot?.connected),
        queue: flockRoomWorkspace.mirror.slot?.queue?.length, ownFrame: flockRoomWorkspace.rooms.map(r => r.ownFrame) })`));
      throw error;
    });
    // And your own board draws the guest's copy before you lift the pen.
    {
      const x = Math.round(width - bx(.25));
      const y = Math.round((by(.5) + by(.55)) / 2);
      await until(() => evaluate(`(() => {
        const w = ${betaWindow};
        const u = w.room.users['.2'];
        const seen = c => Boolean(c && c.isConnected && w.getComputedStyle(c).display !== 'none' && c.getContext('2d').getImageData(${x}, ${y}, 1, 1).data[3]);
        const layer = Array.from(w.room.board.getContext(0).getImageData(${x}, ${y}, 1, 1).data);
        return seen(u?.surface?.slate?.canvas?.[0]);
      })()`), "your board shows the guest's copy before pen up (Step Back on)", 3000).catch(async error => {
        console.error(await evaluate(`(() => {
          const w = ${betaWindow};
          const u = w.room.users['.2'];
          return { user: Boolean(u), slate: Boolean(u?.surface?.slate), slateShown: u?.surface?.slateInUse, buffered: u?.frameBuffer?.buffer?.length, deferred: u?.frameBuffer?.deferredBuffer?.length,
            defer: u?.frameBuffer?.deferDrawing, pressed: u?.surface?.penPressed, users: Object.keys(w.room.users) };
        })()`));
        throw error;
      });
    }
    const live = await evaluate(`${mirrorPoints}.slice(${guestBefore}).filter((p, i, all) => i >= all.findIndex(q => q.action === 'Pd'))`);
    assert.ok(Math.abs(live[0].x - (width - bx(.2))) < 0.05 && Math.abs(live[0].y - by(.5)) < 0.05,
      'the live copy is mirrored: ' + JSON.stringify(live));
    const ownPen = `${betaWindow}.testSocket.packets.slice(${sentBefore}).filter(p => p.command === 'BC' && ['Pd', 'Pm', 'Pu'].includes(p.action)).length`;
    assert.equal(await evaluate(ownPen), 0, 'Step Back still holds the stroke from the server');
    await evaluate(`${betaWindow}.room.myself.surface.penUp(${bx(.3)}, ${by(.55)})`);
    await until(() => evaluate(`(() => { const all = ${mirrorPoints}.slice(${guestBefore}); return all.slice(all.findIndex(p => p.action === 'Pd')).some(p => p.action === 'Pu'); })()`), "guest lifts the pen", 3000);
    // The guest's pen shows only while it draws: after pen up its cursor is
    // hidden, and changing your tool options doesn't show it again.
    const guestCursor = `${betaWindow}.room.users['.2'].surface.cursor.isVisible()`;
    await until(async () => !(await evaluate(guestCursor)), "guest cursor hides after pen up", 3000);
    await evaluate(`${betaWindow}.room.myself.surface.setBrushOption('size', 23)`);
    await until(() => evaluate("testMirrorSocket.packets.some(p => p.action === 'Bop' && p.option === 'size' && Number(p.value) === 23)"), "size change reaches the guest", 3000);
    await delay(300);
    assert.equal(await evaluate(guestCursor), false, 'a tool change does not show the guest cursor');
    assert.equal(await evaluate("testMirrorSocket.packets.filter(p => p.action === 'Psh').length === testMirrorSocket.packets.filter(p => p.action === 'Pd').length"), true,
      'the guest shows its pen once per pen down');
    const stacks = await evaluate(`(() => { const b = ${betaWindow}.room.board; return { undo: b.undoStack.length, before: ${stepBack.undo} }; })()`);
    assert.ok(stacks.undo > stacks.before, 'Step Back recorded the stroke: ' + JSON.stringify(stacks));
    const guestCopied = await evaluate(`${mirrorPoints}.length`);
    await evaluate(`${betaWindow}.room.board.commitAllPendingChanges()`);
    await until(() => evaluate(`${ownPen} > 0 && ${betaWindow}.testSocket.packets.slice(${sentBefore}).some(p => p.command === 'BC' && p.action === 'Pu')`),
      "the commit reaches the server", 8000);
    await delay(600);
    assert.equal(await evaluate(`${mirrorPoints}.length`), guestCopied, 'the commit does not send a second copy to the guest: ' + JSON.stringify(await evaluate(`({ extra: ${mirrorPoints}.slice(${guestCopied} - 2), sent: ${betaWindow}.testSocket.packets.slice(${sentBefore}).filter(p => p.command === 'BC').map(p => p.action) })`)));
    await evaluate(`(() => { const w = ${betaWindow}; w.UI.undoHistoryEnabled = false; w.room.myself.frameBuffer.defaultBlockMessages = false; })()`);
  }
  const wholeBoardWidth = await evaluate(`${betaWindow}.room.board.canvasWidth`);
  const wholePoints = await evaluate(`${mirrorPoints}.slice(${wholeBefore})`);
  assert.ok(Math.abs(wholePoints[0].x - (wholeBoardWidth - bx(.2))) < 0.05 && Math.abs(wholePoints[0].y - by(.3)) < 0.05,
    'whole board reflects your stroke across the board: ' + JSON.stringify(wholePoints));
  await setMirrorControl("mirror-extent", "selection");
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[0])");
  await showMirrorMenu();
  assert.match(await evaluate("document.querySelector('.flock-mirror-status').textContent"), /\.2/, 'menu reports the assigned guest while alpha is active');
  await evaluate(`(() => {
    const mode = ${mirrorMenu}.querySelector('[name=mirror-mode]');
    mode.value = 'both';
    mode.dispatchEvent(new Event('change', { bubbles: true }));
    ${mirrorMenu}.querySelector('[name=mirror-toggle]').click();
  })()`);
  assert.equal(await evaluate(`!${mirrorFrame} && !document.querySelector('.flock-mirror-outline')`), true, 'turning Mirror off removes the hidden frame and overlay');
  assert.equal(await evaluate("testMirrorSocket.readyState === 3 && testMirrorSocket.packets.some(p => p.command === 'USERSET' && p.action === 'Leave')"), true, 'turning Mirror off sends Leave and closes the mirror socket');
  await until(() => evaluate(`!${win(1)}.room.users['.2']`), "server announcement for mirror guest leaving", 3000);
  assert.equal(await evaluate("flockRoomWorkspace.add.disabled"), false, 'turning Mirror off releases a room slot');
  await evaluate("flockRoomWorkspace.select(flockRoomWorkspace.rooms[1])");
  await showMirrorMenu();
  assert.equal(await evaluate(`${mirrorMenu}.querySelector('[name=mirror-mode]').value`), 'both');
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('mod_settings')).mirrorMode"), 'both', 'mirror mode is saved in mod settings');
  await evaluate(`window.testRejectMirror = true; ${mirrorMenu}.querySelector('[name=mirror-toggle]').click()`);
  await until(() => evaluate(`!${mirrorFrame} && document.querySelector('.flock-mirror-status').textContent.includes('This room is full.')`), "mirror reports that the room is full", 10000);
  assert.equal(await evaluate("testMirrorSocket.readyState === 3 && !flockRoomWorkspace.add.disabled && !document.querySelector('.flock-mirror-outline')"), true, 'a rejected mirror join releases its slot and removes the outline');
  await evaluate("window.testRejectMirror = false");
  await evaluate(`${mirrorMenu}.querySelector('[name=mirror-toggle]').click()`);
  await until(() => evaluate(`${mirrorFrame}?.contentWindow.room?.myself?.username === '.2'`), "mirror reenabled in beta", 10000);
  assert.equal(await evaluate(`${mirrorMenu}.hidden`), false, 'the panel stays open when the guest joins');
  // Press Mirror with the pen: it picks Selection, starts when the box is
  // dragged, then gives the pen back.
  await showMirrorMenu();
  await evaluate(`${mirrorMenu}.querySelector('[name=mirror-toggle]').click()`);
  await until(() => evaluate("!flockRoomWorkspace.mirror.slot && !document.querySelector('iframe[data-flock-room-frame=\"mirror\"]')"), "mirror off before the press test", 3000);
  // Signed in, the mirror joins as a second session of your own account, so
  // it has your tools. If the server won't take the account twice in a room
  // (same name back, or a refusal), it joins as a guest instead.
  {
    const mirrorOff = async label => {
      await evaluate(`${mirrorMenu}.querySelector('[name=mirror-toggle]').click()`);
      await until(() => evaluate("!flockRoomWorkspace.mirror.slot && !document.querySelector('iframe[data-flock-room-frame=\"mirror\"]')"), label, 3000);
    };
    const mirrorOn = () => evaluate(`${mirrorMenu}.querySelector('[name=mirror-toggle]').click()`);
    const joined = name => until(() => evaluate(`flockRoomWorkspace.mirror.slot?.connected && flockRoomWorkspace.mirror.slot.name === ${JSON.stringify(name)}`), "mirror joined as " + name, 10000);
    await showMirrorMenu();
    await evaluate(`(() => { const a = ${win(1)}.UI.account; a.token = 'tok-1'; a.uid = 7; window.testMirrorEnters = []; })()`);
    const savedSession = await evaluate("localStorage.getItem('fmod.session')");
    await mirrorOn();
    await joined("Tester_2");
    assert.deepEqual(await evaluate("testMirrorEnters"), [{ username: "Tester", token: "tok-1" }], 'the mirror enters with your account');
    assert.equal(await evaluate("testMirrorSocket.packets.some(p => p.command === 'LOBBY' && p.option === 'RESUME' && p.token === 'tok-1')"), true, 'the mirror resumes your session before it enters');
    assert.equal(await evaluate("flockRoomWorkspace.mirror.slot.signedIn === true && !flockRoomWorkspace.mirror.guestOnly"), true);
    assert.equal(await evaluate("localStorage.getItem('fmod.session')"), savedSession, 'the mirror never saves a session');
    await mirrorOff("signed-in mirror off");

    await evaluate("window.testDupeSameName = true; window.testMirrorEnters = []");
    await mirrorOn();
    await joined(".2");
    assert.deepEqual(await evaluate("testMirrorEnters.map(e => [e.username, e.token])"), [["Tester", "tok-1"], [".", null]], 'given your own name back, the mirror leaves and joins as a guest');
    assert.equal(await evaluate("flockRoomWorkspace.mirror.guestOnly"), true, 'and stays a guest from then on');
    await mirrorOff("same-name mirror off");

    await evaluate("window.testDupeSameName = false; window.testRejectDupe = true; flockRoomWorkspace.mirror.guestOnly = false; window.testMirrorEnters = []");
    await mirrorOn();
    await joined(".2");
    assert.deepEqual(await evaluate("testMirrorEnters.map(e => e.username)"), ["Tester", "."], 'refused with the account, the mirror joins as a guest');
    await mirrorOff("refused mirror off");

    // A refusal Mirror knows (room full) is never retried as a guest.
    await evaluate("window.testRejectDupe = false; window.testRejectMirror = true; flockRoomWorkspace.mirror.guestOnly = false; window.testMirrorEnters = []");
    await mirrorOn();
    await until(() => evaluate(`!flockRoomWorkspace.mirror.slot && document.querySelector('.flock-mirror-status').textContent.includes('This room is full.')`), "signed-in mirror reports a full room", 10000);
    assert.deepEqual(await evaluate("testMirrorEnters.map(e => e.username)"), ["Tester"], 'a full room is not retried as a guest');
    await evaluate(`(() => { const a = ${win(1)}.UI.account; a.token = null; a.uid = 0; window.testRejectMirror = false; flockRoomWorkspace.mirror.guestOnly = false; })()`);
  }
  await evaluate(`${mirrorOpener}.click(); ${win(1)}.UI.sidebar.toolbar.select('selection');
    ${win(1)}.room.myself.surface.setBrushOption('selectiontype', true); ${win(1)}.UI.sidebar.toolbar.select('pen')`);
  assert.equal(await evaluate(`${mirrorMenu}.hidden`), true);
  await evaluate(`${mirrorOpener}.click()`);
  assert.deepEqual(await evaluate(`({ tool: ${win(1)}.room.myself.surface.getCurrentBrush(), state: ${mirrorMenu}.dataset.state })`),
    { tool: 'selection', state: 'armed' }, 'pressing Mirror picks the Selection tool');
  assert.deepEqual(await evaluate(`(() => { const s = ${win(1)}.room.myself.surface;
    return [Boolean(s.getBrushOption('selectiontype')), Boolean(s.getBrushOption('selectionmode'))]; })()`),
    [false, false], 'pressing Mirror picks the rectangle selection');
  const pressPoint = await evaluate(`(() => {
    const board = ${win(1)}.UI.boardContainer[0];
    const bounds = board.getBoundingClientRect();
    for (let y = Math.max(72, Math.ceil(bounds.top + 12)); y < Math.min(innerHeight, bounds.bottom) - 48; y += 12) {
      for (let x = Math.max(12, Math.ceil(bounds.left + 12)); x < Math.min(innerWidth, bounds.right) - 64; x += 12) {
        if (board.contains(document.elementFromPoint(x, y)) && board.contains(document.elementFromPoint(x + 54, y + 36))) return { x, y };
      }
    }
    return null;
  })()`);
  assert.ok(pressPoint, 'beta has room for the press-test selection');
  const pressEnd = { x: pressPoint.x + 54, y: pressPoint.y + 36 };
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...pressPoint });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...pressPoint, button: "left", buttons: 1, clickCount: 1 });
  assert.equal(await evaluate(`${mirrorMenu}.hidden`), false, 'pressing on the board while waiting keeps the panel open');
  const shootMenu = async (name) => {
    if (!process.env.FLOCK_SHOTS) return;
    const box = await evaluate(`(() => { const m = ${mirrorMenu}.getBoundingClientRect(), t = ${mirrorOpener}.closest('ul').getBoundingClientRect();
      const left = Math.max(0, Math.min(m.left, t.left) - 8), top = Math.max(0, t.top - 4);
      return { x: left, y: top, width: Math.min(innerWidth, Math.max(m.right, t.right) + 8) - left, height: Math.max(m.bottom, t.bottom) + 8 - top }; })()`);
    const { data } = await cdp("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 2 } });
    fs.writeFileSync(path.join(process.env.FLOCK_SHOTS, name + ".png"), Buffer.from(data, "base64"));
  };
  await shootMenu("panel-armed");
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...pressEnd, button: "left", buttons: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...pressEnd, button: "left", clickCount: 1 });
  await until(() => evaluate("Boolean(flockRoomWorkspace.mirror.slot)"), "letting go of the box starts Mirror", 3000);
  assert.equal(await evaluate(`${win(1)}.room.myself.surface.getCurrentBrush()`), 'pen', 'your pen comes back once Mirror starts');
  await until(() => evaluate(`${mirrorFrame}?.contentWindow.room?.myself?.username === '.2'`), "mirror from a pressed selection joins beta", 10000);
  assert.deepEqual(await evaluate(`({ hidden: ${mirrorMenu}.hidden, state: ${mirrorOpener}.dataset.state, area: flockRoomWorkspace.mirror.slot.source.mirrorArea })`).then(r => ({ hidden: r.hidden, state: r.state, sized: r.area.w > 0 && r.area.h > 0 })),
    { hidden: false, state: 'on', sized: true }, 'the panel stays open and the button shows Mirror on');
  if (process.env.FLOCK_SHOTS) {
    await shootMenu("panel-on");
  }
  await evaluate(`${mirrorMenu}.querySelector('[name=mirror-close]').click()`);
  // The running area: one dashed orange line, resizable only with the panel open.
  {
    const outline = "flockRoomWorkspace.mirror.slot.outline";
    const area = () => evaluate("({ ...flockRoomWorkspace.mirror.slot.source.mirrorArea })");
    const centre = selector => evaluate(`(() => { const r = ${selector}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const handle = name => `${outline}.querySelector('[data-mirror-handle=${name}]')`;
    const mouse = (type, point, buttons) => cdp("Input.dispatchMouseEvent", { type, ...point,
      button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: 1 });
    const drag = async (from, dx, dy) => {
      const to = { x: from.x + dx, y: from.y + dy };
      await mouse("mouseMoved", from, 0);
      await mouse("mousePressed", from, 1);
      await mouse("mouseMoved", to, 1);
      await mouse("mouseReleased", to, 0);
    };
    const look = await evaluate(`(() => { const o = ${outline}, s = o.ownerDocument.defaultView.getComputedStyle(o);
      return { border: s.borderTopWidth, shadow: s.boxShadow, paint: s.backgroundImage + s.backgroundColor,
        px: parseFloat(o.style.getPropertyValue('--flock-px')) * ${win(1)}.room.board.scale }; })()`);
    assert.equal(look.border, "0px");
    assert.ok(!/255, 255, 255|40, 106, 160/.test(look.paint + look.shadow), "no white or blue border: " + JSON.stringify(look));
    assert.ok(Math.abs(look.px - 1) < 0.001, "lines are one screen pixel: " + look.px);
    const shown = () => evaluate(`getComputedStyle(${handle("se")}).display`);
    assert.equal(await shown(), "none", "no handles while the panel is closed");
    await showMirrorMenu();
    assert.equal(await shown(), "block", "handles show with the panel open");
    const sent = () => evaluate(`${win(1)}.testSocket.packets.filter(p => p.command === 'BC' && p.action === 'Pd').length`);
    const sentBefore = await sent();
    const before = await area();
    await drag(await centre(handle("se")), 60, 45);
    const resized = await area();
    const sameCentre = (a, b) => Math.abs(a.x + a.w / 2 - b.x - b.w / 2) < 0.01 && Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < 0.01;
    assert.ok(resized.w > before.w + 20 && resized.h > before.h + 20 && resized.x < before.x && resized.y < before.y && sameCentre(before, resized),
      "dragging a corner resizes the area on both sides: " + JSON.stringify({ before, resized }));
    // Each edge handle moves its opposite edge too, and leaves the other axis alone.
    for (const [name, dx, dy] of [["w", 15, 0], ["e", 15, 0], ["n", 0, 12], ["s", 0, 12]]) {
      const from = await area();
      await drag(await centre(handle(name)), dx, dy);
      const to = await area();
      const [size, other] = dx ? ["w", "h"] : ["h", "w"];
      // Dragging right or down shrinks from the w and n handles and grows from the e and s handles.
      const change = (to[size] - from[size]) * (name === "e" || name === "s" ? 1 : -1);
      assert.ok(change > 10 && Math.abs(to[other] - from[other]) < 0.01 && sameCentre(from, to),
        name + " handle mirrors the resize: " + JSON.stringify({ from, to }));
    }
    const edited = await area();
    await drag(await centre(handle("move")), 20, 15);
    const moved = await area();
    assert.ok(moved.x > edited.x && moved.y > edited.y && Math.abs(moved.w - edited.w) < 0.01 && Math.abs(moved.h - edited.h) < 0.01,
      "the middle grip moves the area: " + JSON.stringify({ edited, moved }));
    assert.equal(await sent(), sentBefore, "dragging a handle draws nothing");
    assert.equal(await evaluate(`!${mirrorMenu}.hidden && flockRoomWorkspace.mirror.slot.connected && testMirrorSocket.readyState === 1`), true,
      "the panel stays open and Mirror stays on");

    // Off and on again without the guest leaving.
    const points = () => evaluate("testMirrorSocket.packets.filter(p => p.command === 'BC' && p.action === 'Pd').length");
    const stroke = () => evaluate(`(() => { const a = flockRoomWorkspace.mirror.slot.source.mirrorArea, s = ${win(1)}.room.myself.surface;
      s.penDown(a.x + 4, a.y + 4); s.penMove(a.x + 10, a.y + 8); s.penUp(a.x + 10, a.y + 8); })()`);
    await evaluate(`${mirrorMenu}.querySelector('[name=mirror-power]').click()`);
    assert.deepEqual(await evaluate(`({ button: ${mirrorOpener}.textContent, power: ${mirrorMenu}.querySelector('[name=mirror-power]').textContent,
      outline: ${outline}.dataset.state })`), { button: "Mirror paused", power: "Resume", outline: "paused" });
    const pausedAt = await points();
    await stroke();
    await delay(500);
    assert.equal(await points(), pausedAt, "a paused mirror copies nothing");
    assert.equal(await evaluate(`testMirrorSocket.readyState === 1 && Boolean(${win(1)}.room.users['.2'])`), true, "the guest stays in the room");
    await evaluate(`${mirrorMenu}.querySelector('[name=mirror-power]').click()`);
    assert.equal(await evaluate(`${mirrorOpener}.textContent`), "Mirror on");
    await stroke();
    await until(async () => (await points()) > pausedAt, "a resumed mirror copies again", 4000);

    // The mirror line hides while the pen is down inside the area.
    await evaluate(`${mirrorMenu}.querySelector('[name=mirror-close]').click()`);
    const line = () => evaluate(`(() => { const o = ${outline};
      return o.ownerDocument.defaultView.getComputedStyle(o.querySelector('.flock-mirror-axis-x')).opacity; })()`);
    await setMirrorControl("mirror-mode", "both");
    const inside = await centre(outline);
    await mouse("mouseMoved", inside, 0);
    assert.equal(await line(), "1");
    await mouse("mousePressed", inside, 1);
    assert.equal(await line(), "0", "the line hides while drawing");
    await mouse("mouseMoved", { x: inside.x + 5, y: inside.y + 3 }, 1);
    await mouse("mouseReleased", { x: inside.x + 5, y: inside.y + 3 }, 0);
    assert.equal(await line(), "0", "the line stays hidden just after pen up, then fades back");
    await until(async () => Number(await line()) > 0.99, "the line fades back in", 4000);
    // Move picks up the area, and a same-size upload moves the area with it.
    await showMirrorMenu();
    const moveResult = await evaluate(`(() => {
      const mirror = flockRoomWorkspace.mirror, slot = mirror.slot, source = slot.source;
      const picked = [];
      source.client.moveAreaSelection = rect => { picked.push(rect); return true; };
      mirror.moveButton.click();
      const rect = picked[0];
      const sentBefore = testMirrorSocket.packets.length;
      // Move down 6, or up when the area already touches the board's bottom edge.
      const dy = rect.y + rect.h + 6 <= source.client.room.board.canvasHeight ? 6 : -6;
      const chunk = { command: "IMG", action: "PARTIAL", ttype: "selection", timestamp: 7, firstPart: true, layerCount: 1, layer: 0,
        position: 1, max: 1, x: rect.x + 10, y: rect.y + dy, width: rect.w, height: rect.h, rotation: 0, chunk: "AA==", compressed: false };
      mirror.outgoing(source, chunk);
      const area = source.mirrorArea;
      return { rect, area, dy, moving: Boolean(mirror.moving), sent: testMirrorSocket.packets.length - sentBefore };
    })()`);
    assert.ok(Math.abs(moveResult.area.x - (moveResult.rect.x + 10)) < 0.01 && Math.abs(moveResult.area.y - (moveResult.rect.y + moveResult.dy)) < 0.01 &&
      moveResult.area.w === moveResult.rect.w && moveResult.area.h === moveResult.rect.h, "the area follows its moved pixels: " + JSON.stringify(moveResult));
    assert.equal(await evaluate("Boolean(flockRoomWorkspace.mirror.slot)"), true, "moving keeps the mirror running");
    // Save opens the gallery dialog on the area's pixels.
    const saved = await evaluate(`(() => {
      const mirror = flockRoomWorkspace.mirror, source = mirror.slot.source, calls = [];
      source.client.ui.saveDialog = { show: (...args) => calls.push(args) };
      source.client.ui.layerIsVisible = () => true;
      mirror.saveButton.click();
      const [type, [image]] = calls[0] || [];
      const area = source.mirrorArea;
      return { type, w: image?.width, h: image?.height, area };
    })()`);
    assert.equal(saved.type, "custom", "Save opens the gallery save dialog");
    assert.ok(Math.abs(saved.w - saved.area.w) <= 2 && Math.abs(saved.h - saved.area.h) <= 2, "Save sends the area's pixels: " + JSON.stringify(saved));
  }
  await evaluate("flockRoomWorkspace.rooms[1].close.click()");
  assert.equal(await evaluate(`!${mirrorFrame} && testMirrorSocket.readyState === 3`), true, 'closing the source room closes its mirror socket');
  await evaluate(`window.testRequirePassword = false;
    if (testSavedSession === null) localStorage.removeItem('fmod.session');
    else localStorage.setItem('fmod.session', testSavedSession);
  `);
  assert.equal(await evaluate("flockRoomWorkspace.rooms.map(s => s.name).join(',')"), "alpha,gamma");
  assert.equal(await evaluate("flockRoomWorkspace.rooms.every(s => s.connected)"), true);
  await evaluate("flockRoomWorkspace.rooms[0].close.click()");
  assert.deepEqual(await evaluate(`(() => {
    const workspace = flockRoomWorkspace;
    const board = workspace.rooms[0]?.client.ui.boardContainer[0];
    const style = board && getComputedStyle(board);
    const rect = board?.getBoundingClientRect();
    return { rooms: workspace.rooms.map(s => s.name), connected: workspace.rooms[0]?.connected,
      visible: Boolean(board?.isConnected && style.display !== 'none' && style.visibility === 'visible' && rect.width > 0 && rect.height > 0) };
  })()`), { rooms: ['gamma'], connected: true, visible: true });
  await checkAddBesideLeave('after primary room closes');
  await evaluate("flockRoomWorkspace.rooms[0].close.click()");
  assert.equal(await evaluate("flockRoomWorkspace.rooms.length"), 0);
  assert.deepEqual(await evaluate("window.testHiddenFocus || []"), [], 'no hidden frame may take keyboard focus');
  {
    // A fresh start with the mod's theme off on FlockMod Dark: the colours are sampled from FlockMod's
    // theme at load, with no settings touched (the installed app came up light here).
    await evaluate(`UI.userPreferences.setProperty("theme", "dark");
      const ms = JSON.parse(localStorage.getItem("mod_settings")); ms.customDefaultStyles = false; localStorage.setItem("mod_settings", JSON.stringify(ms));`);
    await cdp("Page.reload");
    await until(() => evaluate(`document.readyState === "complete" && !!window.UI && !!document.querySelector("link[name='currentTheme']")`).catch(() => false),
      "page reloads with the mod's theme off", 20000);
    const fresh = () => evaluate(`(() => { if (!document.body || !document.querySelector("link[name='currentTheme']")) return null;
      const lum = c => { const p = (c.match(/[\\d.]+/g) || [255, 255, 255]).map(Number); return (p[0] + p[1] + p[2]) / 765; };
      const box = document.createElement("div"); box.innerHTML = '<div class="fm-set"><div class="fm-set-card">x</div></div><div class="dRankLegend">x</div>';
      document.body.append(box);
      const out = { href: document.querySelector("link[name='currentTheme']").getAttribute("href").slice(0, 40),
        card: lum(getComputedStyle(box.querySelector(".fm-set-card")).backgroundColor),
        legend: lum(getComputedStyle(box.querySelector(".dRankLegend")).backgroundColor),
        D: (document.querySelector(".fmdWordmark .fmdD") && getComputedStyle(document.querySelector(".fmdWordmark .fmdD")).color) || "missing" };
      box.remove(); return out; })()`);
    let f;
    await until(async () => { f = await fresh().catch(() => null); return f && f.D !== "missing" && f.href.includes("themes/dark.css") && f.card < 0.3 && f.legend < 0.3; },
      "after a reload with the mod's theme off, FlockMod Dark's colours are sampled", 8000).catch(e => { throw new Error(e.message + " " + JSON.stringify(f)); });
    assert.equal(f.D, "rgb(255, 140, 66)", "the D is orange after a reload with the mod's theme off " + JSON.stringify(f));
  }
  console.log("PASS multi-room workspace, PM and moderation routing, room settings, undo/redo, drawing isolation, and Mirror");
}

check().catch(error => {
  console.error(error);
  process.exitCode = 1;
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
});
