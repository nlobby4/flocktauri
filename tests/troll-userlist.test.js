// Checks that flagged (tr.troll) rows in the userlist render at the top and in a larger font,
// using the real customCss from extension/injected.js in headless Chrome or Edge.
// Run: node tests/troll-userlist.test.js  (exits 1 on failure)
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const src = fs.readFileSync(path.join(__dirname, "../extension/injected.js"), "utf8");
// the theme is now built from a colour palette: run the real builder with the default palette
const vm = require("vm");
const a = src.indexOf("// ---- Colour scheme"), b = src.indexOf("function loadSettings");
const c = src.indexOf("function buildCustomCss"), cEnd = src.indexOf("}${d.extra}`;", c);
if (a < 0 || c < 0 || cEnd < 0) { console.error("FAIL: buildCustomCss not found"); process.exit(1); }
const themeCss = vm.runInNewContext(src.slice(a, b) + src.slice(c, src.indexOf("}", cEnd + 14) + 1) + ";buildCustomCss(DEFAULT_PALETTE)");
// the troll rows live in the always-on mod CSS, so they work with the theme override off (no theme CSS in the page)
const uiStart = src.indexOf("const dUiCss = `"), uiEnd = src.indexOf("\n`;", uiStart);
const css = vm.runInNewContext(src.slice(a, b) + src.slice(uiStart, uiEnd + 3) + ";dUiCss");
if (themeCss.includes("troll-glow")) { console.error("FAIL: troll rules are back in the theme CSS"); process.exit(1); }

const browsers = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium",
].filter(p => fs.existsSync(p));
if (!browsers.length) { console.error("FAIL: no Chrome/Edge found"); process.exit(1); }

const row = (name, cls) => `<tr name="${name}" class="${cls}"><td class="text-center">i</td><td>${name}</td></tr>`;
const html = `<!doctype html><html><head><style>${css}</style></head><body>
<table><tbody id="userlist">
${row("me", "myself")}${row("alice", "someoneelse")}${row("bob", "someoneelse")}${row("griefer", "someoneelse troll")}${row("carol", "someoneelse")}${row("mirror", "someoneelse flock-mirror-guest")}${row("mirrortroll", "someoneelse flock-mirror-guest troll")}
</tbody></table>
<pre id="out"></pre>
<script>
const rows = [...document.querySelectorAll("#userlist > tr")];
const byTop = rows.slice().sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map(r => r.getAttribute("name"));
const size = n => parseFloat(getComputedStyle(document.querySelector('tr[name="' + n + '"]')).fontSize);
document.getElementById("out").textContent = "RESULT" + JSON.stringify({ byTop, troll: size("griefer"), normal: size("alice"), mirrorOpacity: parseFloat(getComputedStyle(document.querySelector('tr[name="mirror"]')).opacity), mirrorTroll: size("mirrortroll") }) + "END";
</script></body></html>`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "troll-userlist-"));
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
check(res.byTop[0] === "griefer", `troll row is first (order: ${res.byTop.join(", ")})`);
check(res.byTop.slice(1).join(",") === "me,alice,bob,carol,mirror,mirrortroll", "other rows keep their order");
check(res.troll > res.normal, `troll row font is larger (${res.troll}px vs ${res.normal}px)`);
check(res.mirrorOpacity < 1, `mirror guest row is dimmed (opacity ${res.mirrorOpacity})`);
check(res.mirrorTroll === res.normal, `mirror guest row ignores troll styling (${res.mirrorTroll}px vs ${res.normal}px)`);
process.exit(failed ? 1 : 0);
