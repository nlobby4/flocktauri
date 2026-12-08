// Checks the loading splash looks like 13.5.11's: plain black, without the corner glows and dot grid
// FlockMod 13.5.12 added. Loads extension/flockmod.css first and FlockMod's 13.5.12 splash rules after it,
// the order the app uses (our style goes in at document start, FlockMod's stylesheet follows).
// Run: node tests/splash.test.js  (exits 1 on failure)
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const css = fs.readFileSync(path.join(__dirname, "../extension/flockmod.css"), "utf8");
// copied from https://flockmod.com/draw/css/fm/flockmod.css?v=6b3ee606 (13.5.12)
const siteCss = ".splashScreen{height:100%;width:100%;overflow:hidden;background-color:#000;background-image:radial-gradient(56rem 38rem at 18% 12%,rgba(172,179,186,.16),transparent 70%),radial-gradient(56rem 42rem at 86% 92%,rgba(79,86,96,.26),transparent 70%);background-repeat:no-repeat;position:fixed;top:0;z-index:999999;opacity:1;transition:opacity 2s ease;font-family:'Helvetica Neue',Arial,sans-serif}\n" +
    ".splashScreen::before{content:\"\";position:absolute;inset:0;pointer-events:none;background-image:radial-gradient(rgba(255,255,255,.09) 1px,transparent 1.4px);background-size:22px 22px}";

const browsers = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium",
].filter(p => fs.existsSync(p));
if (!browsers.length) { console.error("FAIL: no Chrome/Edge found"); process.exit(1); }

const page = ours => `<!doctype html><html><head>${ours ? `<style>${css}</style>` : ""}<style>${siteCss}</style></head><body>
<div class="splashScreen"><div class="logoArea"></div></div>
<pre id="out"></pre>
<script>
const el = document.querySelector(".splashScreen");
const s = getComputedStyle(el), b = getComputedStyle(el, "::before");
document.getElementById("out").textContent = "RESULT" + JSON.stringify({
  bg: s.backgroundColor, image: s.backgroundImage, before: b.content, beforeImage: b.backgroundImage
}) + "END";
</script></body></html>`;

function render(ours) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "splash-"));
    const file = path.join(dir, "page.html");
    fs.writeFileSync(file, page(ours));
    let out;
    try {
        out = execFileSync(browsers[0], ["--headless=new", "--disable-gpu", "--mute-audio", `--user-data-dir=${path.join(dir, "profile")}`,
            "--dump-dom", "file:///" + file.replace(/\\/g, "/")], { encoding: "utf8", timeout: 60000 });
    } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
    const r = /RESULT(.*?)END/.exec(out);
    if (!r) { console.error("FAIL: no result from browser"); process.exit(1); }
    return JSON.parse(r[1].replace(/&quot;/g, '"'));
}

let failed = 0;
const check = (ok, msg) => { console.log((ok ? "ok   " : "FAIL ") + msg); if (!ok) failed++; };
const stock = render(false);
check(/radial-gradient/.test(stock.image) && stock.before !== "none", "control: stock 13.5.12 has the glows and dots");
const ours = render(true);
check(ours.bg === "rgb(0, 0, 0)", `splash stays black (${ours.bg})`);
check(ours.image === "none", `no corner glows (${ours.image})`);
check(ours.before === "none", `no dot grid (::before content ${ours.before})`);
process.exit(failed ? 1 : 0);
