// Checks that the open chat dialog no longer darkens the board, while other modal dialogs still do.
// Loads FlockMod's own .dialogModal rule plus extension/flockmod.css in headless Chrome or Edge.
// Run: node tests/chat-tint.test.js  (exits 1 on failure)
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const css = fs.readFileSync(path.join(__dirname, "../extension/flockmod.css"), "utf8");
// copied from https://flockmod.com/draw/css/fm/flockmod.css
const siteCss = ".dialogModal{background-color:rgb(0,0,0,.5);pointer-events:auto}";

const browsers = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium",
].filter(p => fs.existsSync(p));
if (!browsers.length) { console.error("FAIL: no Chrome/Edge found"); process.exit(1); }

const html = `<!doctype html><html><head><style>${siteCss}</style><style>${css}</style></head><body>
<div id="chat" class="dialogHolder fullscreen dialogModal"><div class="dialog dialogVisible" name="chat"></div></div>
<div id="config" class="dialogHolder fullscreen dialogModal"><div class="dialog dialogVisible" name="config"></div></div>
<pre id="out"></pre>
<script>
const s = id => getComputedStyle(document.getElementById(id));
document.getElementById("out").textContent = "RESULT" + JSON.stringify({
  chatBg: s("chat").backgroundColor, chatPe: s("chat").pointerEvents, configBg: s("config").backgroundColor
}) + "END";
</script></body></html>`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chat-tint-"));
const file = path.join(dir, "page.html");
fs.writeFileSync(file, html);
let out;
try {
    out = execFileSync(browsers[0], ["--headless=new", "--disable-gpu", "--mute-audio", `--user-data-dir=${path.join(dir, "profile")}`,
        "--dump-dom", "file:///" + file.replace(/\\/g, "/")], { encoding: "utf8", timeout: 60000 });
} finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
const r = /RESULT(.*?)END/.exec(out);
if (!r) { console.error("FAIL: no result from browser"); process.exit(1); }
const res = JSON.parse(r[1].replace(/&quot;/g, '"'));

let failed = 0;
const check = (ok, msg) => { console.log((ok ? "ok   " : "FAIL ") + msg); if (!ok) failed++; };
check(res.chatBg === "rgba(0, 0, 0, 0)", `chat holder is transparent (${res.chatBg})`);
check(res.chatPe === "auto", `chat holder still catches clicks like before (${res.chatPe})`);
check(res.configBg === "rgba(0, 0, 0, 0.5)", `other modal dialogs keep the tint (${res.configBg})`);
process.exit(failed ? 1 : 0);
