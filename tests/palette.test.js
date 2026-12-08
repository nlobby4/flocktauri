// Checks the colour scheme in extension/injected.js: the default palette must give back the
// original D theme byte for byte (tests/fixtures/theme-default.css), other palettes must retheme
// it with no default accent or neutrals left over, every preset must keep text and links readable,
// and palettes saved in the old four colour shape must migrate.
// (Deliberate differences: the main-page version tag, and .topNavbar colour was var(--bs-white), now the palette emphasis colour, which is #fff by default.)
// Run: node tests/palette.test.js [path/to/injected.js]  (exits 1 on failure)
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, "../extension/injected.js"), "utf8");
// template literals read CRLF as LF, so compare on LF
const golden = fs.readFileSync(path.join(__dirname, "fixtures/theme-default.css"), "utf8").split(String.fromCharCode(13)).join("").split("@@VERSION@@").join(require("../package.json").version);

const a = src.indexOf("// ---- Colour scheme");
const b = src.indexOf("function loadSettings");
const c = src.indexOf("function buildCustomCss");
const cEnd = src.indexOf("}${d.extra}`;", c);
if (a < 0 || b < 0 || c < 0 || cEnd < 0) { console.error("FAIL: palette code not found"); process.exit(1); }
const code = src.slice(a, b) + "\n" + src.slice(c, src.indexOf("}", cEnd + 14) + 1) +
    "\n;({ buildCustomCss, derivePalette, normalizePalette, DEFAULT_PALETTE, PALETTE_PRESETS, PALETTE_KEYS, lumHex, buildPaletteVarsCss, buildBootstrapVarsCss });";
const m = vm.runInNewContext(code);

let failed = 0;
const check = (name, ok, extra) => {
    console.log((ok ? "PASS " : "FAIL ") + name + (!ok && extra ? "  " + extra : ""));
    if (!ok) failed++;
};
const contrast = (x, y) => {
    const [hi, lo] = [m.lumHex(x), m.lumHex(y)].sort((p, q) => q - p);
    return (hi + 0.05) / (lo + 0.05);
};

// hex case is irrelevant to CSS (the original wrote one rank colour as #FFF)
const same = (x, y) => x.toLowerCase() === y.toLowerCase();
check("default palette reproduces the original theme exactly", same(m.buildCustomCss(m.DEFAULT_PALETTE), golden));
check("missing palette is the default", same(m.buildCustomCss(undefined), golden));
check("junk palette values fall back to defaults",
    JSON.stringify(m.normalizePalette({ primary: "red", secondary: 5, tertiary: "#FFF", accent: null, text: "#abc" })) ===
    JSON.stringify({ primary: "#1a2631", secondary: "#34495e", tertiary: "#ffffff", accent: "#ff8c42", text: "#aabbcc" }));
// palettes saved before the five colour scheme: primary was the orange accent, plus a background
check("old four colour palette migrates",
    JSON.stringify(m.normalizePalette({ primary: "#2563eb", secondary: "#dde5f0", background: "#f4f7fb", text: "#1b2633" })) ===
    JSON.stringify({ primary: "#ebf0f7", secondary: "#dde5f0", tertiary: "#50667d", accent: "#2563eb", text: "#1b2633" }));
check("old default palette still gives the original theme",
    same(m.buildCustomCss({ primary: "#ff8c42", secondary: "#34495e", background: "#1a1a1a", text: "#ecf0f1" }), golden));
check("a saved 1.9.2 default (grey primary) becomes the new default",
    same(m.buildCustomCss({ primary: "#1a1a1a", secondary: "#34495e", tertiary: "#50667d", accent: "#ff8c42", text: "#ecf0f1" }), golden));
check("the panel colour is exactly primary", ["pink-purple", "green-dark"].every(id => {
    const pr = m.PALETTE_PRESETS.find(x => x.id === id).palette;
    return same(m.derivePalette(pr).sd3, pr.primary);
}));
check("preset order and names", m.PALETTE_PRESETS.map(x => x.name).join("|") === "DDark|Pink Dark|Green Dark (default)");
// A new install starts on Green Dark with the theme override on; saved settings are left alone
{
    const green = JSON.stringify(m.PALETTE_PRESETS.find(x => x.id === "green-dark").palette);
    const load = stored => vm.runInNewContext(src.slice(a, src.indexOf("function saveSettings")) + ";loadSettings()",
        { localStorage: { getItem: () => stored }, console: { error() {} } });
    const fresh = load(null);
    check("new install: theme override is on", fresh.customDefaultStyles === true);
    check("new install: palette is Green Dark", JSON.stringify(fresh.palette) === green, JSON.stringify(fresh.palette));
    check("unreadable settings: Green Dark with the override on", JSON.stringify(load("{oops").palette) === green && load("{oops").customDefaultStyles === true);
    const saved = load(JSON.stringify({ customDefaultStyles: false, palette: m.PALETTE_PRESETS[1].palette }));
    check("saved palette and override choice are kept", saved.customDefaultStyles === false && JSON.stringify(saved.palette) === JSON.stringify(m.PALETTE_PRESETS[1].palette));
    check("settings saved before palettes existed keep the D theme", JSON.stringify(load(JSON.stringify({ modAsked: true })).palette) === JSON.stringify(m.DEFAULT_PALETTE));
}
check("text colour reaches filled buttons when it reads on the accent", m.derivePalette({ ...m.DEFAULT_PALETTE, accent: "#1d4ed8", text: "#fde68a" }).onP === "#fde68a");
check("a new style palette is left alone",
    JSON.stringify(m.normalizePalette(m.PALETTE_PRESETS[2].palette)) === JSON.stringify(m.PALETTE_PRESETS[2].palette));
check("palette has the five keys", JSON.stringify(Object.keys(m.DEFAULT_PALETTE)) === JSON.stringify(["primary", "secondary", "tertiary", "accent", "text"]));

const defaults = ["#ff8c42", "255, 140, 66", "#1a1a1a", "#34495e", "#50667d", "#2c3e50", "#1a2631", "#212e3b", "#566573", "#95a5a6", "#ecf0f1"];
for (const pr of m.PALETTE_PRESETS) {
    const css = m.buildCustomCss(pr.palette);
    const p = pr.palette;
    check(pr.id + ": five colours", m.PALETTE_KEYS.every(k => /^#[0-9a-f]{6}$/.test(p[k])));
    check(pr.id + ": no unfilled placeholders", !/${|undefined|NaN/.test(css));
    check(pr.id + ": accent, primary and text are used",
        css.includes("--bs-primary: " + p.accent) && css.includes("--bs-body-bg: " + m.derivePalette(p).bg) && css.includes("--bs-body-color: " + p.text));
    if (pr.id !== "dark-orange") {
        const left = defaults.filter(x => css.toLowerCase().includes(x));
        check(pr.id + ": no leftover default accent or neutrals", !left.length, left.join(" "));
        check(pr.id + ": secondary and tertiary are used", css.includes("--bs-gray-800: " + p.secondary) && css.includes(p.tertiary));
        check(pr.id + ": room boards follow the palette", css.includes("--room-chrome:") && css.includes("--room-accent: " + p.accent));
    }
    check(pr.id + ": text readable on primary (>= 7:1)", contrast(p.text, p.primary) >= 7, contrast(p.text, p.primary).toFixed(2));
    check(pr.id + ": text readable on secondary (>= 4.5:1)", contrast(p.text, p.secondary) >= 4.5, contrast(p.text, p.secondary).toFixed(2));
    check(pr.id + ": accent visible on primary (>= 3:1)", contrast(p.accent, p.primary) >= 3, contrast(p.accent, p.primary).toFixed(2));
    const d = m.derivePalette(p);
    check(pr.id + ": text readable on the card background (>= 4.5:1)", contrast(p.text, d.sd3) >= 4.5, contrast(p.text, d.sd3).toFixed(2));
    check(pr.id + ": text readable on hover rows (>= 4.5:1)", contrast(p.text, d.gy) >= 4.5, contrast(p.text, d.gy).toFixed(2));
    check(pr.id + ": muted text readable on primary (>= 4.5:1)", contrast(d.muted, p.primary) >= 4.5, contrast(d.muted, p.primary).toFixed(2));
    if (pr.id !== "dark-orange") check(pr.id + ": text on accent readable (>= 3:1)", contrast(d.onP, p.accent) >= 3, contrast(d.onP, p.accent).toFixed(2));
    check(pr.id + ": room border and hover show against the board chrome (>= 1.25:1)", contrast(d.roomBorder, d.roomChrome) >= 1.25 && contrast(d.roomHover, d.roomChrome) >= 1.25, contrast(d.roomBorder, d.roomChrome).toFixed(2) + " / " + contrast(d.roomHover, d.roomChrome).toFixed(2));
    check(pr.id + ": page behind the boards is not near white (luminance <= 0.6)", m.lumHex(d.bg) <= 0.6 || pr.id === "dark-orange" && m.lumHex(d.bg) < 0.1, m.lumHex(d.bg).toFixed(2));
    check(pr.id + ": text readable on the page behind the boards (>= 4.5:1)", contrast(p.text, d.bg) >= 4.5, contrast(p.text, d.bg).toFixed(2));
    const vars = m.buildPaletteVarsCss(p);
    check(pr.id + ": always-on variables", vars.includes("--fm-accent: " + p.accent) && vars.includes("--fm-tertiary: " + p.tertiary) && !/undefined|NaN/.test(vars));
}
const pkgVersion = JSON.parse(fs.readFileSync(path.join(__dirname, "../package.json"), "utf8")).version;
check("MOD_VERSION matches package.json", new RegExp("const MOD_VERSION = \"" + pkgVersion.replace(/./g, "\.") + "\";").test(src), pkgVersion);
check("main page shows the version", src.includes('content: "v${MOD_VERSION}"'));
const light = m.derivePalette({ primary: "#c9d3e3", secondary: "#b2bfd4", tertiary: "#92a3c0", accent: "#1d4ed8", text: "#16202e" });
check("a custom light palette flips emphasis text to black", light.emph === "#000");
check("dark theme keeps white emphasis text", m.derivePalette(m.PALETTE_PRESETS.find(x => x.id === "green-dark").palette).emph === "#fff");

// --fm-brand is the mod's fixed orange (crown, D, wordmark, Add room, Mirror), the same on every theme.
const off = m.buildBootstrapVarsCss(m.DEFAULT_PALETTE).split("\n").filter(l => !/--fm-(on-)?brand/.test(l)).join("\n");
const onVars = m.buildPaletteVarsCss(m.DEFAULT_PALETTE);
const varNames = s => (s.match(/--fm-[a-z-]+(?=:)/g) || []).sort().join();
check("override off: same --fm-* names as override on", varNames(m.buildBootstrapVarsCss(m.DEFAULT_PALETTE)) === varNames(onVars));
check("override off: variables resolve to FlockMod's --bs-* values", /--fm-accent: var\(--bs-primary\)/.test(off) && /--fm-text: var\(--bs-body-color\)/.test(off) && /--fm-secondary: var\(--bs-secondary-bg\)/.test(off));
check("override off: no palette colour leaks in", !m.PALETTE_KEYS.some(k => off.toLowerCase().includes(m.DEFAULT_PALETTE[k].toLowerCase())));
check("applyPaletteVars picks the --bs-* set when the override is off", /themeOn \? buildPaletteVarsCss\(palette\) : buildBootstrapVarsCss\(palette\)/.test(src));

// FlockMod 13.5.12 colours its brush catalog, tip gallery and select boxes only in its theme file,
// which the override replaces: without our own rules the catalog panel is see-through.
for (const palette of [m.DEFAULT_PALETTE, ...Object.values(m.PALETTE_PRESETS).map(p => p.palette || p)]) {
    const css = m.buildCustomCss(palette);
    const varValue = name => (css.match(new RegExp(name.replace(/[-]/g, "\\-") + ":\\s*([^;]+);")) || [])[1];
    const opaque = value => {
        const v = (value || "").trim();
        const ref = v.match(/^var\((--[a-z0-9-]+)\)$/);
        if (ref) return opaque(varValue(ref[1]));
        return /^#([0-9a-f]{6}|[0-9a-f]{6}ff)$/i.test(v);
    };
    for (const sel of [".brushCatalogPanel", ".brushCatalogCategories", ".tipGalleryInfo", ".fmList > select"]) {
        const rule = css.match(new RegExp("(^|\\n)" + sel.replace(/[.>]/g, "\\$&") + "\\s*\\{([^}]*)\\}"));
        const bg = rule && (rule[2].match(/background-color:\s*([^;]+);/) || [])[1];
        check(`theme gives ${sel} an opaque background (${palette.primary})`, opaque(bg), bg);
    }
}

console.log(failed ? failed + " check(s) failed" : "all checks passed");
process.exit(failed ? 1 : 0);
