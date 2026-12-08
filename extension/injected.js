let drawbot;
let drawgame;
let drawgameChatCommands;
let modsocket;
let messagehandler;
let broadcasthandler;
let trollmonitor;
let actionhandler;
let modsDialogInject;
let bg_image

`
    TODO

    look into homography for new transform handles

`

console.log("Mods loaded...");

// ---- Colour scheme -------------------------------------------------------
// Five colours drive the whole theme. Three neutrals: primary (page and dialog background),
// secondary (panels and buttons) and tertiary (raised surfaces, hovers, borders). Then accent
// (links, headings, active tabs, highlights) and text. derivePalette() mixes every in-between
// shade from these five; the default palette gives back the original D theme exactly.
// Every literal colour in the extension lives in the block below (tests/no-hardcoded-colours.test.js).
// colour-literals-allowed: begin
// Fixed colours that mean something on their own and do not follow the palette.
const SEMANTIC_COLOURS = {
    white: "#fff", black: "#000",
    // Bootstrap's named hues and status colours
    blue: "#4a90e2", indigo: "#7c5cdb", purple: "#9b6dd6", pink: "#e85d99", teal: "#1abc9c",
    success: "#2ecc71", info: "#3498db", warning: "#ffb347", danger: "#e74c3c",
    // FlockMod rank name colours (RU uses the palette's emphasis colour)
    rank: { UU: "#bdbdbdff", TU: "#ffda35ff", RM: "#1db924ff", FM: "#2bd3e6ff", LM: "#3981c4ff", RO: "#ff8725ff", GM: "#ff20daff" },
    // alerts: the troll row flash and the red navbar version tag
    alertRed: "red", alertYellow: "yellow",
    // the mod's own marks (crown, the D, wordmark, Add room, Mirror): fixed orange on every theme, and text on it
    brand: "#ff8c42", onBrand: "#1f1a16",
    // drawbot ink for canvas drawing (timers, boxes)
    ink: { black: "#000", white: "#FFF", red: "#F00", yellow: "#ffd736" }
};
const DEFAULT_PALETTE = { primary: "#1a2631", secondary: "#34495e", tertiary: "#50667d", accent: "#ff8c42", text: "#ecf0f1" };
const PALETTE_PRESETS = [
    { id: "dark-orange", name: "DDark", palette: { ...DEFAULT_PALETTE } },
    { id: "pink-purple", name: "Pink Dark", palette: { primary: "#281c37", secondary: "#3a2750", tertiary: "#5b4180", accent: "#ff5fa8", text: "#f3e9fa" } },
    { id: "green-dark", name: "Green Dark (default)", palette: { primary: "#172820", secondary: "#223d30", tertiary: "#3a6350", accent: "#4ed19a", text: "#e6f2ec" } }
];
// What a new install starts with, and what Reset goes back to. DEFAULT_PALETTE stays the original D
// theme: saved palettes are migrated against it and missing colours fall back to it.
const FIRST_RUN_PALETTE = PALETTE_PRESETS.find(pr => pr.id === "green-dark").palette;
// Shade values the original D theme used; the default palette returns exactly these.
const EXACT_SHADES = {
    p: "#ff8c42", pRgb: "255, 140, 66", pHi: "#ffb885", pHiRgb: "255, 184, 133", pLo: "#994d1f",
    t: "#ecf0f1", tRgb: "236, 240, 241", bg: "#1a1a1a", bgRgb: "26, 26, 26",
    s: "#34495e", sRgb: "52, 73, 94", s6: "#2c3e50", s6Rgb: "44, 62, 80",
    sd1: "#10171e", sd2: "#17232f", sd3: "#1a2631", sd4: "#1e2c39", sd5: "#212e3b", sl: "#50667d",
    gy: "#566573", gyRgb: "86, 101, 115", muted: "#95a5a6", emph: "#fff", emphRgb: "255, 255, 255", onP: "#fff", sAlt: "#34495f",
    g5: "#212829", g6: "#283435", btnBg: "#1b252f", sbs: "#1e252c", lbs: "#263238", dbs: "#0d0d0d", hl: "#4d3415", extra: "",
    secBorder: "#3d4a56", code: "#ffb347", onAccent: "#1f1a16", wordmark: "#7D8E96", preview: "#1a1e22",
    successText: "#5ddb8c", infoText: "#6bb6e8", warningText: "#ffc98a", dangerText: "#f17a6d",
    successBg: "#0f3d23", infoBg: "#142e43", warningBg: "#4d3415", dangerBg: "#451712",
    successBorder: "#1f7a47", infoBorder: "#2472a4", warningBorder: "#cc7a1f", dangerBorder: "#a62820",
    gtBg: "#44454a", gtFg: "#fff", guBg: "#aaafb2", guFg: "#000", gsBg: "#c1af7d", gsFg: "#000", chanUser: "#e7d18f", bubbleFg: "#555",
    roomChrome: "#1a2631", roomBorder: "#3d4a56", roomHover: "#2c3e50", roomText: "#eef2f5", roomMuted: "#c0cbd4", roomAccent: "#81b5d7",
    rank: { ...SEMANTIC_COLOURS.rank }
};
// the grey page colour that primary used to be in the default look (for migrating saved palettes)
const OLD_DEFAULT_PAGE = "#1a1a1a";
// colour-literals-allowed: end
const PALETTE_KEYS = ["primary", "secondary", "tertiary", "accent", "text"];

function normalizeHex(v, fallback) {
    v = typeof v === "string" ? v.trim().toLowerCase() : "";
    if (/^#[0-9a-f]{3}$/.test(v)) v = "#" + [...v.slice(1)].map(c => c + c).join("");
    return /^#[0-9a-f]{6}$/.test(v) ? v : fallback;
}
// Accepts the old four colour shape too: { primary: accent orange, secondary, background, text }.
// Primary used to be the page background (a grey in the default look). It is now the main panel
// colour, so an old page colour is mixed toward secondary to get the matching panel colour.
function panelFromPage(page, secondary) {
    page = normalizeHex(page, OLD_DEFAULT_PAGE); secondary = normalizeHex(secondary, DEFAULT_PALETTE.secondary);
    return page === OLD_DEFAULT_PAGE && secondary === DEFAULT_PALETTE.secondary ? DEFAULT_PALETTE.primary : mixHex(page, secondary, 0.4);
}
function normalizePalette(p) {
    p = p || {};
    if (p.background !== undefined && p.accent === undefined) {
        p = { primary: panelFromPage(p.background, p.secondary), secondary: p.secondary, accent: p.primary, text: p.text };
    } else if (normalizeHex(p.primary, "") === OLD_DEFAULT_PAGE && normalizeHex(p.secondary, "") === DEFAULT_PALETTE.secondary) {
        p = { ...p, primary: DEFAULT_PALETTE.primary };
    }
    const out = {};
    PALETTE_KEYS.forEach(k => { out[k] = normalizeHex(p[k], DEFAULT_PALETTE[k]); });
    return out;
}
function hexToRgb(h) { h = normalizeHex(h, h); return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); }
function rgbToHex(c) { return "#" + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join(""); }
function mixHex(a, b, t) { const x = hexToRgb(a), y = hexToRgb(b); return rgbToHex(x.map((v, i) => v + (y[i] - v) * t)); }
function lumHex(h) {
    const [r, g, b] = hexToRgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastHex(a, b) { const [hi, lo] = [lumHex(a), lumHex(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); }
// whichever of the candidates reads best on bg
function bestOn(bg, ...candidates) { return candidates.reduce((best, c) => contrastHex(c, bg) > contrastHex(best, bg) ? c : best); }
// text on an accent fill: the palette's text colour whenever it reads (3:1), otherwise the better of text and page
function onAccentText(accent, text, page) { return contrastHex(text, accent) >= 3 ? text : bestOn(accent, text, page); }
function isDefaultPalette(p) {
    const n = normalizePalette(p);
    return PALETTE_KEYS.every(k => n[k] === DEFAULT_PALETTE[k]);
}
function derivePalette(palette) {
    if (isDefaultPalette(palette)) return { ...EXACT_SHADES };
    const S = SEMANTIC_COLOURS;
    const { primary: Panel, secondary: Sec, tertiary: T, accent: A, text: X } = normalizePalette(palette);
    // primary is the main panel colour (the deep ramp's 0.4 step); the page behind it is the
    // point on the same ramp at 0, so the panels come out as exactly the colour that was picked
    const P = mixHex(Panel, Sec, -0.4 / 0.6);
    // dark theme: the page is darker than the text. The deep end of the panel ramp runs
    // primary -> secondary, the raised end secondary -> tertiary, whichever way that goes.
    const dark = lumHex(Panel) < lumHex(X);
    const deep = t => mixHex(P, Sec, t);      // 0 = primary, 1 = secondary, below 0 goes past primary
    const raised = t => mixHex(Sec, T, t);    // 0 = secondary, 1 = tertiary
    const rgb = h => hexToRgb(h).join(", ");
    // light themes: the page behind the boards is a step darker than the panels, never white
    const pageBg = dark ? P : mixHex(Panel, T, 0.7);
    const d = {
        p: A, pRgb: rgb(A),
        pHi: mixHex(A, X, 0.4), pLo: mixHex(A, P, 0.45),
        t: X, tRgb: rgb(X),
        bg: pageBg, bgRgb: rgb(pageBg),
        s: Sec, sRgb: rgb(Sec), sAlt: Sec,
        s6: deep(0.75),
        sd1: deep(0.12), sd2: deep(0.3), sd3: deep(0.4), sd4: deep(0.5),
        // borders: a bit deeper than panels on dark themes, toward tertiary on light ones
        sd5: dark ? deep(0.6) : raised(0.7),
        sl: T,
        gy: mixHex(raised(0.8), X, 0.08),
        muted: mixHex(X, T, 0.4),
        emph: dark ? S.white : S.black, emphRgb: rgb(dark ? S.white : S.black),
        g5: deep(0.2), g6: deep(0.35),
        btnBg: deep(0.3), sbs: deep(0.35), lbs: deep(0.5), dbs: deep(-0.35),
        hl: mixHex(A, P, 0.7),
        onP: onAccentText(A, X, P), onAccent: onAccentText(A, X, P),
        secBorder: raised(0.3),
        code: dark ? S.warning : mixHex(S.warning, X, 0.55),
        wordmark: mixHex(X, T, 0.55), preview: deep(-0.2),
        chanUser: mixHex(A, X, 0.5), bubbleFg: mixHex(X, P, 0.6)
    };
    ["success", "info", "warning", "danger"].forEach(k => {
        d[k + "Text"] = mixHex(S[k], X, 0.3);
        d[k + "Bg"] = mixHex(S[k], P, 0.75);
        d[k + "Border"] = mixHex(S[k], P, 0.35);
    });
    // rank names keep FlockMod's colours; light themes darken them toward the text so they stay readable
    d.rank = {};
    Object.keys(S.rank).forEach(k => { d.rank[k] = dark ? S.rank[k] : mixHex(S.rank[k], X, 0.5); });
    // gallery tag badges
    d.gtBg = raised(0.5); d.gtFg = bestOn(d.gtBg, X, P);
    d.guBg = mixHex(T, X, 0.5); d.guFg = bestOn(d.guBg, X, P);
    d.gsBg = mixHex(A, d.guBg, 0.55); d.gsFg = bestOn(d.gsBg, X, P);
    // room board chrome (flockmod.css reads these through the --fm-room-* variables)
    Object.assign(d, { roomChrome: d.sd3, roomBorder: mixHex(d.sd3, X, 0.24), roomHover: mixHex(d.sd3, X, 0.14), roomText: X, roomMuted: d.muted, roomAccent: A });
    d.pHiRgb = rgb(d.pHi); d.s6Rgb = rgb(d.s6); d.gyRgb = rgb(d.gy);
    // room boards keep their own chrome in flockmod.css; point it at the palette
    d.extra = [
        "",
        ".flock-room-workspace.flock-room-workspace,",
        ".flock-room-boards.flock-room-boards,",
        ".flock-room-dropdown.flock-room-dropdown.flock-room-dropdown {",
        "    --room-chrome: " + d.roomChrome + ";",
        "    --room-border: " + d.roomBorder + ";",
        "    --room-hover: " + d.roomHover + ";",
        "    --room-text: " + d.roomText + ";",
        "    --room-muted: " + d.roomMuted + ";",
        "    --room-accent: " + d.roomAccent + ";",
        "}"
    ].join("\n");
    return d;
}
// CSS variables for the mod's own UI (D menu, hints, room boards, mirror). Always on, so they exist
// whether or not the theme override is, and they follow the saved (or previewed) palette.
// With the theme override off the mod's own UI follows FlockMod's theme (its --bs-* variables), not the saved palette.
function buildBootstrapVarsCss(palette) {
    const d = derivePalette(palette), S = SEMANTIC_COLOURS;
    const rgb = h => hexToRgb(h).join(", ");
    return `:root {
    --fm-primary: var(--bs-body-bg);
    --fm-secondary: var(--bs-secondary-bg);
    --fm-tertiary: var(--bs-tertiary-bg);
    --fm-accent: var(--bs-primary);
    --fm-accent-rgb: var(--bs-primary-rgb);
    --fm-on-accent: var(--bs-body-bg);
    --fm-text: var(--bs-body-color);
    --fm-muted: var(--bs-secondary-color);
    --fm-emph: var(--bs-emphasis-color, var(--bs-body-color));
    --fm-panel: var(--bs-secondary-bg);
    --fm-input: var(--bs-body-bg);
    --fm-raised: var(--bs-secondary-bg);
    --fm-panel-border: var(--bs-border-color);
    --fm-wordmark: var(--bs-secondary-color);
    --fm-black-rgb: ${rgb(S.black)};
    --fm-brand: ${S.brand};
    --fm-brand-rgb: ${rgb(S.brand)};
    --fm-on-brand: ${S.onBrand};
${Object.keys(d.rank).map(k => "    --fm-rank-" + k + ": " + d.rank[k] + ";\n").join("")}    --fm-room-chrome: var(--bs-secondary-bg);
    --fm-room-border: var(--bs-border-color);
    --fm-room-hover: var(--bs-tertiary-bg);
    --fm-room-text: var(--bs-body-color);
    --fm-room-muted: var(--bs-secondary-color);
    --fm-room-accent: var(--bs-primary);
    --fm-room-preview: var(--bs-body-bg);
    --fm-on-accent-strong: var(--bs-body-bg);
}`;
}
function buildPaletteVarsCss(palette) {
    const d = derivePalette(palette), pal = normalizePalette(palette), S = SEMANTIC_COLOURS;
    const rgb = h => hexToRgb(h).join(", ");
    return `:root {
    --fm-primary: ${pal.primary};
    --fm-secondary: ${pal.secondary};
    --fm-tertiary: ${pal.tertiary};
    --fm-accent: ${pal.accent};
    --fm-accent-rgb: ${rgb(pal.accent)};
    --fm-on-accent: ${d.onP};
    --fm-text: ${pal.text};
    --fm-muted: ${d.muted};
    --fm-emph: ${d.emph};
    --fm-panel: ${d.sd3};
    --fm-input: ${d.sd4};
    --fm-raised: ${d.s};
    --fm-panel-border: ${d.sd5};
    --fm-wordmark: ${d.wordmark};
    --fm-black-rgb: ${rgb(S.black)};
    --fm-brand: ${S.brand};
    --fm-brand-rgb: ${rgb(S.brand)};
    --fm-on-brand: ${S.onBrand};
${Object.keys(d.rank).map(k => "    --fm-rank-" + k + ": " + d.rank[k] + ";\n").join("")}    --fm-room-chrome: ${d.roomChrome};
    --fm-room-border: ${d.roomBorder};
    --fm-room-hover: ${d.roomHover};
    --fm-room-text: ${d.roomText};
    --fm-room-muted: ${d.roomMuted};
    --fm-room-accent: ${d.roomAccent};
    --fm-room-preview: ${d.preview};
    --fm-on-accent-strong: ${d.onAccent};
}`;
}
// FlockMod's own themes (dark.css and the rest) paint elements with fixed colours and leave Bootstrap's
// --bs-* variables at their light defaults. With the mod's theme off, read the colours FlockMod's theme
// actually draws from hidden probe elements, so the mod's UI matches it. Null before <body> exists.
function sampleFlockTheme() {
    if (!document.body) return null;
    const box = document.createElement("div");
    box.setAttribute("aria-hidden", "true");
    box.style.cssText = "position:absolute;left:-9999px;top:-9999px;width:10px;height:10px;visibility:hidden;pointer-events:none";
    box.innerHTML = '<div class="dialog"><input class="form-control"></div><div class="dropdown-menu"></div>' +
        '<div class="sidebarNavbar"><div class="navbar-nav"><a class="nav-link">x</a></div></div>';
    document.body.appendChild(box);
    const css = (sel, prop) => {
        const value = getComputedStyle(box.querySelector(sel))[prop] || "";
        const parts = value.match(/[\d.]+/g);
        if (!parts || parts.length < 3 || (parts.length > 3 && Number(parts[3]) === 0)) return null;
        return parts.slice(0, 3).map(Number);
    };
    const out = {
        "body-bg": css(".dialog", "backgroundColor"),
        "body-color": css(".dialog", "color"),
        // No border in the theme reads back as the text colour; only take a real one.
        "border-color": (() => { const d = getComputedStyle(box.querySelector(".dialog"));
            return d.borderTopStyle !== "none" && parseFloat(d.borderTopWidth) > 0 ? css(".dialog", "borderTopColor") : null; })(),
        "secondary-bg": css(".sidebarNavbar", "backgroundColor") || css(".dialog .form-control", "backgroundColor"),
        "tertiary-bg": css(".dropdown-menu", "backgroundColor"),
        "secondary-color": css(".sidebarNavbar .nav-link", "color")
    };
    box.remove();
    return out["body-bg"] && out["body-color"] ? out : null;
}
function flockThemeVarsCss() {
    const t = sampleFlockTheme();
    if (!t) return "";
    const lines = [];
    for (const key of Object.keys(t)) {
        if (!t[key]) continue;
        lines.push("    --bs-" + key + ": rgb(" + t[key].join(", ") + ");");
        if (key !== "border-color" && key !== "secondary-color") lines.push("    --bs-" + key + "-rgb: " + t[key].join(", ") + ";");
    }
    lines.push("    --bs-emphasis-color: rgb(" + t["body-color"].join(", ") + ");");
    return ["", ":root {", ...lines, "}"].join("\n");
}
function applyPaletteVars(palette, themeOn) {
    if (themeOn === undefined) themeOn = !window.modSettings || window.modSettings.customDefaultStyles !== false;
    let style = document.getElementById("fm-palette-vars");
    if (!style) {
        style = document.createElement("style");
        style.id = "fm-palette-vars";
        (document.head || document.documentElement).appendChild(style);
    }
    // Sample with the old variables out of the way so the probes see FlockMod's theme alone.
    if (!themeOn) style.textContent = "";
    style.textContent = themeOn ? buildPaletteVarsCss(palette) : buildBootstrapVarsCss(palette) + flockThemeVarsCss();
    watchFlockTheme();
}
// FlockMod's own themes, as its Settings > Theme menu lists them.
const FLOCK_THEMES = [["dark", "Dark"], ["light", "Light"], ["classic", "Classic"]];
const modThemeOn = () => !window.modSettings || window.modSettings.customDefaultStyles !== false;
const flockThemePref = () => (window.UI && UI.userPreferences ? UI.userPreferences.getProperty("theme", "dark") : "dark");
const flockThemeHref = theme => UI.baseDir + "themes/" + theme + ".css?v=" + UI.assetVersion;
function presetIdFor(palette) {
    const cur = normalizePalette(palette);
    const hit = PALETTE_PRESETS.find(pr => PALETTE_KEYS.every(k => pr.palette[k] === cur[k]));
    return hit ? hit.id : "custom";
}
// The mod's themes in FlockMod's own Theme menu (Settings). Picking one there and applying turns the
// mod's theme on with that preset; picking a FlockMod theme turns it off. FlockMod's saved theme stays
// a real FlockMod theme, so it is what shows whenever the mod's theme is off.
if (typeof window !== "undefined") window.flockThemeMenu = {
    fill(select) {
        if (!select || !select.length) return;
        select.find("optgroup.fm-mod-themes").remove();
        if (!select.find("optgroup.fm-flock-themes").length) {
            select.children("option").wrapAll('<optgroup class="fm-flock-themes" label="FlockMod"></optgroup>');
        }
        const group = $('<optgroup class="fm-mod-themes" label="Mod themes"></optgroup>');
        PALETTE_PRESETS.forEach(pr => group.append($("<option>").val("mod:" + pr.id).text(pr.name)));
        const current = presetIdFor(window.modSettings && window.modSettings.palette);
        if (current === "custom") group.append($("<option>").val("mod:custom").text("Custom"));
        select.append(group);
        select.val(modThemeOn() ? "mod:" + current : flockThemePref());
    },
    beforeApply(select) {
        const value = String(select.val() || "");
        window.modSettings ??= {};
        if (value.startsWith("mod:")) {
            const pr = PALETTE_PRESETS.find(x => x.id === value.slice(4));
            const changed = !modThemeOn() || (pr && presetIdFor(window.modSettings.palette) !== pr.id);
            window.modSettings.customDefaultStyles = true;
            if (pr) window.modSettings.palette = { ...pr.palette };
            if (changed) saveSettings(window.modSettings);
            applyPaletteVars(window.modSettings.palette, true);
            mod.applyCustomDefaultTheme();
            // FlockMod keeps its own saved theme underneath.
            select.val(flockThemePref());
            return;
        }
        mod.originalThemeHref = flockThemeHref(value);
        if (modThemeOn()) {
            window.modSettings.customDefaultStyles = false;
            saveSettings(window.modSettings);
            if (value === flockThemePref()) mod.revertToOriginalTheme();
            applyPaletteVars(window.modSettings.palette, false);
        }
    },
    afterApply(select) {
        // FlockMod's loadTheme swaps the sheet back to its own; the mod's theme goes on top again.
        if (modThemeOn()) mod.applyCustomDefaultTheme();
        this.fill(select);
    }
};
// FlockMod swaps its theme by changing the currentTheme link's href (and our setting toggles it too):
// sample again once the new sheet has loaded, and once the page body exists.
function watchFlockTheme() {
    if (watchFlockTheme.done) return;
    const refresh = () => {
        // The mod's own sheet is in place (on, or previewed from the D menu): leave its palette alone.
        const current = document.querySelector("link[name='currentTheme']");
        if (current && (current.getAttribute("href") || "").startsWith("data:")) return;
        // Early in page load window.modSettings is not set yet: read the saved settings, or a theme-off
        // user would never get FlockMod's colours sampled.
        let s = window.modSettings;
        if (!s) { try { s = loadSettings(); } catch (e) { s = null; } }
        // A FlockMod theme previewed in the mod's menu counts as off until Apply or close.
        const on = !window.__fmPreviewThemeOff && (!s || s.customDefaultStyles !== false);
        if (!on) applyPaletteVars(s && s.palette, false);
    };
    const link = document.querySelector("link[name='currentTheme']");
    if (link) {
        link.addEventListener("load", refresh);
        watchFlockTheme.done = true;
    }
    if (!watchFlockTheme.ready) {
        watchFlockTheme.ready = true;
        // The theme sheet has usually loaded before the link is found, so its load event never fires:
        // sample once the body exists and again when every sheet has loaded.
        if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { refresh(); watchFlockTheme(); });
        if (document.readyState !== "complete") window.addEventListener("load", () => { refresh(); watchFlockTheme(); });
    }
}


// Kept in step with package.json by bump-version.js
const MOD_VERSION = "1.10.3";

const STORAGE_KEY = 'mod_settings';

const DEFAULT_SETTINGS = {
    serverConnection: true,
    modAsked: false,      // the old first-run question was answered; a "No thanks" then keeps the mod server off
    customDefaultStyles: true,
    customCssEnabled: true,
    customCss: "",
    palette: { ...FIRST_RUN_PALETTE },
    dTrollDetection: true,   // D's TrollMonitor (with its sound); wins over Zexium's "Detect Trolling" if both are on
    trollSpeedLimit: 3000,   // px/s for D's detector
    trollQuietNotMod: true,  // no troll ping while the user's own rank is below Trusted User (name kept so saved settings carry over)
    discordStatus: true      // app only: show the current room on Discord (src-tauri/src/discord-status.js)
};

function loadSettings() {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        const parsed = stored ? JSON.parse(stored) : {};
        // The old "Custom troll sound" box became the on/off box for D's detector
        if (parsed.dTrollDetection === undefined && parsed.customTrollSound !== undefined) {
            parsed.dTrollDetection = !!parsed.customTrollSound;
        }
        // Merge stored settings with defaults (handles future added fields)
        const merged = { ...DEFAULT_SETTINGS, ...parsed };
        // The mod server is on unless the user said no to the old first-run question or later turned it off.
        if (!merged.modAsked) {
            merged.serverConnection = true;
            merged.modAsked = true;
        }
        // Only a new install gets the first-run palette. Settings saved before palettes existed keep the D theme.
        merged.palette = stored ? normalizePalette(parsed.palette) : { ...FIRST_RUN_PALETTE };
        try { modSettingsBaseline = JSON.stringify(merged); } catch (e) { /* tests load this alone */ }
        return merged;
    } catch (e) {
        console.error("Error loading FlockMod settings:", e);
    }
    return { ...DEFAULT_SETTINGS, palette: { ...FIRST_RUN_PALETTE } };
}

// What this frame last loaded or saved. Every room frame keeps its own copy of the settings, so a save writes
// only the keys this frame changed and keeps the rest from storage; an old copy can't undo another frame's change.
let modSettingsBaseline = null;

function saveSettings(settings) {
    try {
        let stored = {};
        try { stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {}; } catch (e) { /* write ours */ }
        let base = {};
        try { base = JSON.parse(modSettingsBaseline || "{}") || {}; } catch (e) { /* write ours */ }
        const out = { ...stored };
        for (const key of Object.keys(settings)) {
            if (!(key in stored) || JSON.stringify(settings[key]) !== JSON.stringify(base[key])) out[key] = settings[key];
        }
        if (stored.modAsked) out.modAsked = true;
        Object.assign(settings, out);
        modSettingsBaseline = JSON.stringify(out);
        localStorage.setItem(STORAGE_KEY, modSettingsBaseline);
        console.log("Settings saved to localStorage");
    } catch (e) {
        console.error("Error saving FlockMod settings:", e);
    }
}

// Data the "flockbridge" bot publishes through the mod server. Every frame with a ModSocket keeps its own copy;
// window.flockBridge reads from the top window's socket when it has one. Nothing here connects on its own.
const bridgeLocal = {
    connected: false,
    rooms: new Map(),
    syncers: new Map(),   // "name\naccount" or "name\nguest" -> KB/s, from flockbridge's sync speed tests
    socket: null,
    pending: new Map(),
    listeners: new Set()
};

function bridgeEmit(type) {
    for (const fn of [...bridgeLocal.listeners]) {
        try { fn(type); } catch (e) { console.error("flockBridge listener failed:", e); }
    }
    try {
        window.dispatchEvent(new CustomEvent('flockbridge', { detail: { type } }));
    } catch (e) { /* no window events here */ }
}

function bridgeDecodeMinutes(base64) {
    const text = atob(String(base64 || ""));
    const out = new Uint16Array(text.length >> 1);
    for (let i = 0; i < out.length; i++) {
        out[i] = text.charCodeAt(i * 2) | (text.charCodeAt(i * 2 + 1) << 8);
    }
    return out;
}

function bridgeSettle(key, value) {
    const entry = bridgeLocal.pending.get(key);
    if (!entry) return;
    bridgeLocal.pending.delete(key);
    clearTimeout(entry.timer);
    entry.resolve(value);
}

function bridgeReset() {
    const wasConnected = bridgeLocal.connected;
    bridgeLocal.connected = false;
    bridgeLocal.rooms = new Map();
    for (const key of [...bridgeLocal.pending.keys()]) bridgeSettle(key, null);
    if (wasConnected) bridgeEmit('bridge');
}

// Guests reuse names, so a guest and an account with the same name are separate entries.
// The ranking changes slowly, so the last one is kept on this computer. It is there for the first sync after
// start-up and in private rooms, where the mod server is not connected.
const SYNCERS_CACHE_KEY = 'flockbridge_syncers';
const SYNCERS_CACHE_MS = 3 * 24 * 60 * 60 * 1000;
function bridgeCacheSyncers(list) {
    try { localStorage.setItem(SYNCERS_CACHE_KEY, JSON.stringify({ at: Date.now(), list })); } catch (e) { /* storage full or blocked */ }
}
function bridgeLoadSyncers() {
    try {
        const cached = JSON.parse(localStorage.getItem(SYNCERS_CACHE_KEY) || 'null');
        if (!cached || !Array.isArray(cached.list) || !(Date.now() - cached.at <= SYNCERS_CACHE_MS)) return new Map();
        return bridgeSyncMap(cached.list);
    } catch (e) { return new Map(); }
}
// The first entry for a name wins.
function bridgeSyncMap(list) {
    const map = new Map();
    for (const item of list) {
        if (!item || typeof item.name !== 'string' || !item.name || typeof item.guest !== 'boolean') continue;
        if (typeof item.kbps !== 'number' || !Number.isFinite(item.kbps) || item.kbps < 0) continue;
        const key = bridgeSyncKey(item.name, item.guest);
        if (!map.has(key)) map.set(key, item.kbps);
    }
    return map;
}
const bridgeSyncKey = (name, guest) => String(name).toLowerCase() + (guest ? '\nguest' : '\naccount');

// Handles the bridge messages of the server protocol. Returns true when the message was one of them.
function bridgeReceive(data) {
    switch (data && data.type) {
        case 'bridge':
            bridgeLocal.connected = data.connected === true;
            if (!bridgeLocal.connected) {
                bridgeLocal.rooms = new Map();
                for (const key of [...bridgeLocal.pending.keys()]) bridgeSettle(key, null);
            }
            bridgeEmit('bridge');
            return true;
        case 'rooms': {
            if (!Array.isArray(data.rooms)) return true;
            const rooms = new Map();
            for (const item of data.rooms) {
                if (!item || typeof item.room !== 'string' || !item.room) continue;
                rooms.set(item.room.toLowerCase(), {
                    room: item.room,
                    users: Number(item.users) || 0,
                    active15: Number.isFinite(item.active15) ? item.active15 : undefined
                });
            }
            bridgeLocal.rooms = rooms;
            bridgeEmit('rooms');
            return true;
        }
        case 'syncers': {
            if (!Array.isArray(data.list)) return true;
            bridgeLocal.syncers = bridgeSyncMap(data.list);
            bridgeCacheSyncers(data.list);
            bridgeEmit('syncers');
            return true;
        }
        case 'active':
        case 'ages':
        case 'thumb': {
            if (typeof data.room !== 'string') return true;
            let payload = data;
            if (data.type === 'ages') {
                try {
                    payload = { ...data, minutes: bridgeDecodeMinutes(data.minutes) };
                } catch (e) {
                    payload = null;
                }
            }
            bridgeSettle(data.type + '\n' + data.room.toLowerCase(), payload);
            return true;
        }
        case 'none':
            if (typeof data.what === 'string' && typeof data.room === 'string') {
                bridgeSettle(data.what + '\n' + data.room.toLowerCase(), null);
            }
            return true;
    }
    return false;
}

// Asks this frame's own socket. Identical requests in flight share one promise; no answer in 8 s gives null.
function bridgeRequest(what, room) {
    const name = String(room || '');
    if (!['active', 'ages', 'thumb'].includes(what) || !name) return Promise.resolve(null);
    // Never name a private or password room to the mod server, even in a request.
    if (!bridgeRoomShareable(name)) return Promise.resolve(null);
    const key = what + '\n' + name.toLowerCase();
    const existing = bridgeLocal.pending.get(key);
    if (existing) return existing.promise;
    const socket = bridgeLocal.socket;
    if (!bridgeLocal.connected || !socket || !socket.socket || socket.socket.readyState !== WebSocket.OPEN) {
        return Promise.resolve(null);
    }
    const entry = {};
    entry.promise = new Promise(resolve => { entry.resolve = resolve; });
    entry.timer = setTimeout(() => bridgeSettle(key, null), 8000);
    bridgeLocal.pending.set(key, entry);
    socket.send({ type: 'GET', what, room: name });
    return entry.promise;
}

function bridgeTop() {
    try {
        if (window.top !== window && window.top.flockBridge) return window.top.flockBridge;
    } catch (e) { /* cross-origin top */ }
    return null;
}

function bridgeRoomFrame(room) {
    try {
        const key = String(room || '').toLowerCase();
        const slots = (window.top.flockRoomWorkspace || window.flockRoomWorkspace)?.rooms || [];
        for (const slot of slots) {
            if (String(slot.name || '').toLowerCase() !== key) continue;
            const api = slot.frame?.contentWindow?.flockBridge;
            if (api && api._request) return api;
        }
    } catch (e) { /* frame not reachable */ }
    return null;
}

// The ranking this window can see: the top window's when it has one, otherwise this frame's own.
function bridgeSyncSpeeds() {
    const top = bridgeTop();
    if (top && top._local && top._local.syncers && top._local.syncers.size) return top._local.syncers;
    return bridgeLocal.syncers;
}

// The order to ask for a board: an optional `priority` list (no caller passes one now), then the fastest
// measured syncers, then modded users, then FlockMod's own order. `speedOf(name)` gives KB/s or null.
function bridgeOrderSyncList(list, { priority = [], speedOf = () => null, isModded = () => false } = {}) {
    const rank = (name) => {
        if (priority.includes(name)) return 0;
        if (speedOf(name) !== null) return 1;
        return isModded(name) ? 2 : 3;
    };
    return list.map((name, index) => ({ name, index, rank: rank(name) })).sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        if (a.rank === 1) return speedOf(b.name) - speedOf(a.name) || a.index - b.index;
        return a.index - b.index;
    }).map((item) => item.name);
}

// The top window's bridge when it is connected, otherwise this frame's own.
function bridgeSource() {
    const top = bridgeTop();
    if (top && top._local && top._local.connected) return top._local;
    return bridgeLocal;
}

bridgeLocal.syncers = bridgeLoadSyncers();

window.flockBridge = {
    get connected() { return bridgeSource().connected === true; },
    get rooms() { return bridgeSource().rooms; },
    // Measured sync speed in KB/s of someone in the room, or null when flockbridge has no ranking for them.
    syncSpeed(name, isGuest) {
        const speed = bridgeSyncSpeeds().get(bridgeSyncKey(name, isGuest === true));
        return speed === undefined ? null : speed;
    },
    get(what, room) {
        if (what === 'active') {
            // Only a socket that joined the room is answered, so ask the frame that is in it.
            const api = bridgeRoomFrame(room);
            if (api && api !== window.flockBridge) return api._request(what, room);
            return bridgeRequest(what, room);
        }
        const top = bridgeTop();
        if (top && top._local && top._local.connected && top._request) return top._request(what, room);
        return bridgeRequest(what, room);
    },
    onChange(fn) {
        if (typeof fn !== 'function') return () => {};
        bridgeLocal.listeners.add(fn);
        return () => bridgeLocal.listeners.delete(fn);
    },
    _request: bridgeRequest,
    _local: bridgeLocal
};

// This frame's room workspace and the top window's (an added room's frame sees the top one's slots).
function modWorkspaces() {
    const list = [window.flockRoomWorkspace];
    try { list.push(window.top.flockRoomWorkspace); } catch (e) { /* cross-origin top */ }
    return list.filter((w, i) => w && list.indexOf(w) === i);
}

// Only public rooms with no password are ever shared with the mod server.
function modRoomIsPublic(room) {
    if (!room || room.private !== false || room.password) return false;
    const key = String(room.name).toLowerCase();
    for (const workspace of modWorkspaces()) {
        if (workspace.lockedRooms?.has(key)) return false;
        const slots = [workspace.primary, ...(workspace.rooms || [])];
        if (slots.some(slot => slot?.password && String(slot.name || slot.client?.room?.name).toLowerCase() === key)) return false;
        // A room being entered with a password, before workspace.joined() copies it to slot.password.
        if (slots.some(slot => slot?.enterRequest?.roompwd && String(slot.enterRequest.room).toLowerCase() === key)) return false;
    }
    return true;
}

// A room name may go to the mod server only if the user is in that room and it is public.
// An unknown name is refused, so nothing about a room is sent until we can tell what kind it is.
function bridgeRoomShareable(name) {
    const key = String(name || '').toLowerCase();
    const rooms = [window.room];
    for (const workspace of modWorkspaces()) {
        for (const slot of [workspace.primary, ...(workspace.rooms || [])]) {
            try { rooms.push(slot?.client?.room); } catch (e) { /* frame gone */ }
        }
    }
    return modRoomIsPublic(rooms.find(room => room && String(room.name || '').toLowerCase() === key));
}

class ModSocket{
    constructor(){
        bridgeLocal.socket = this;
        this.userId = null;
        this.users = new Map();
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 10;
    }
    
    connect(){
        // Check if connection is allowed in config
        if (!window.modSettings?.serverConnection) {
            console.log("Server connection disabled in settings");
            return;
        }

        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            console.error("Max reconnection attempts reached");
            return;
        }
        
        if (this.socket) {
            this.socket.onclose = null;
            this.socket.onerror = null;
            this.socket.onmessage = null;
            this.socket.onopen = null;
            this.socket.close();
        }
        
        this.socket = new WebSocket("wss://flocksockets.devorous.deno.net");
        
        this.socket.onopen = () => {
            console.log("Mod server connected");
            this.reconnectAttempts = 0;
            this.isConnected = true;
            // JOIN sent while connecting (or before a reconnect) goes out now
            if (this.lastJoin) this.socket.send(JSON.stringify(this.lastJoin));
        }
        
        this.socket.onmessage = (event) => {
            try {
                this.receive(JSON.parse(event.data));
            } catch (e) {
                console.error("Failed to parse message:", e);
            }
        }
        
        this.socket.onerror = (error) => {
            console.log("D socket error:", error);
        }
        
        this.socket.onclose = (event) => {
            console.log("D socket closed:", event.code, event.reason);
            this.isConnected = false;
            bridgeReset();

            // Only reconnect if setting is still enabled
            if (!window.modSettings?.serverConnection) {
                console.log("Mod server connection disabled, not reconnecting");
                return;
            }
            
            this.reconnectAttempts++;
            
            // Exponential backoff with max delay of 30 seconds
            const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
            setTimeout(() => {
                console.log(`Reconnect attempt ${this.reconnectAttempts}...`);
                this.connect();
            }, delay);
        }
    }
    // Stay connected but in no room. A new socket is the only way to leave a room on the server,
    // and it sends nothing about where the user is now.
    leaveRoom() {
        // Already open or opening with no room: nothing to leave, and the backoff is left alone.
        if (!this.lastJoin && this.socket && this.socket.readyState <= 1) return;
        this.lastJoin = null;
        this.reconnectAttempts = 0;
        this.users.clear();
        mod.modUsers = this.users;
        mod.updateUsers();
        this.connect();
    }
    disconnect() {
        if (this.socket) {
            console.log("Disconnecting from mod server");
            this.isConnected = false;
            this.lastJoin = null;       // never resend an old room after leaving the server
            this.socket.onclose = null; // Prevent reconnection
            this.socket.close();
            this.socket = null;
            this.users.clear();
            bridgeReset();
            mod.modUsers = this.users;
            mod.updateUsers();
        }
    }
    receive(data) {
        switch(data.type) {
            case 'init':
                this.userId = data.id;
                break;

            case 'PING':
                this.send({ type: 'PONG' });
                break;

            // A new user joined
            case 'userJoined':
                this.users.set(data.user.id, data.user);
                mod.modUsers = this.users;
                mod.updateUsers();
                break;

            // A user left
            case 'userLeft':
                this.users.delete(data.id);
                mod.modUsers = this.users;
                mod.updateUsers();
                break;

            // Full user snapshot (initial sync or resync)
            case 'userList':
                this.users.clear();
                for (const user of data.users) {
                    this.users.set(user.id, user);
                }
                mod.modUsers = this.users;
                mod.updateUsers();
                break;

            default:
                // Bridge data; anything else from older or other servers is ignored
                bridgeReceive(data);
        }
    }


    
    send(data){
        // remember the room we are in, so it is (re)sent whenever the socket opens
        if (data && data.type === 'JOIN') this.lastJoin = data;
        if(this.socket && this.socket.readyState === WebSocket.OPEN){
            this.socket.send(JSON.stringify(data));
        } else {
            if (!(data && data.type === 'JOIN')) console.log("Cannot send - mod socket not open");
        }
    }
}
 
const startButton = document.getElementById("startButton");
if (startButton) {
    setTimeout(()=>{
        startButton.click(); 
    },500)
    
}


const splashScreenText = document.getElementsByClassName('splashScreenText')[0];


if(splashScreenText){
    splashScreenText.innerHTML = 'FLOCKMO<span>D</span>'
}

class ModHandler{
    constructor(){
        this.room = null;
        this.currentUsers = [];
        this.modUsers = [];
        this.connected = false;
        this.currentRoomName = null;
        this.originalTheme = null;
        this.homography = null;
    }
    initialize() {
        this.room = window.room;
        this.currentUsers = window.room.users;
        this.height = this.room.board.canvasHeight;
        this.width = this.room.board.canvasWidth;

        // Only reset "firstSyncDone" if the room name has actually changed
        if (this.currentRoomName !== this.room.name) {
            console.log(`[Mod] New room detected (${this.room.name}). Resetting sync flags.`);
            this.firstSyncDone = false;
            this.currentRoomName = this.room.name;
        } else {
            console.log(`[Mod] Reconnected to same room (${this.room.name}). Preserving sync state.`);
        }
        // Reset the resync trigger (because we just connected, we start fresh timer-wise)
        this.shouldResync = false;
        this.startConnectionMonitor();
    }
    updateUsers(){
        for(let [id,m] of this.modUsers){
            let u = Object.values(this.currentUsers).find(u =>
                (u.username === m.name && this.room.name === m.room)
            )
            if(u){
                this.modifyUser(u);
                
            }

        }
    }
    modifyUser(user){
        user.modded = true;
        window.UI.sidebar.userList.updateUser(user) //Uses the modified updateUser function from this.setupRoomOverrides

    }
    handleRoomConnected() {
        console.log("Room connected");
        this.initialize();

        if (!drawbot) {
            drawbot = new Drawbot();
        }

        if (!drawgame) {
            drawgame = new Drawgame(0, 1920, 0, 1080);
        }

        if (!drawgameChatCommands) {
            drawgameChatCommands = new DrawgameChatCommands(messagehandler);
        }
        if (!trollmonitor){
            trollmonitor = new TrollMonitor();
        }
        this.setupRoomOverrides();
        wiggleCrown();

        // Only connect to mod socket if setting is enabled
        if (window.modSettings?.serverConnection && !modRoomIsPublic(this.room)) {
            // The lobby (after leaving a room) and private rooms are never shared, and any earlier
            // public room is dropped. The connection stays, with no room, as at start-up, so the
            // join menus keep their active counts.
            if (!modsocket) modsocket = new ModSocket();
            modsocket.leaveRoom();
        } else if (window.modSettings?.serverConnection) {
            if (!modsocket) {
                modsocket = new ModSocket();
            }
            modsocket.connect();
            modsocket.send({
                'type': 'JOIN', 
                'id': modsocket.userId, 
                'name': this.room.myself.username, 
                'room': this.room.name
            });
        }

        setTimeout(()=>{
            this.updateUsers();
            trollmonitor.getUsers(); 
        }, 50);
    }
    handleRoomDisconnected() {
        console.log("Leaving room");
        trollmonitor.removeUsers();
    }
    setupInterception() {
        if (window.room) {
            this.connected = true;

            window.modSettings = loadSettings(); 
            
            // 1. Handle Custom CSS (Textbox)
            if (window.modSettings.customCssEnabled && window.modSettings.customCss) {
                this.applyTextboxCss(window.modSettings.customCss);
            }

            // 2. Handle Custom Default Theme (The big block at the bottom)
            const $themeLink = $("head link[name='currentTheme']");
            const currentHref = $themeLink.attr("href") || "";

            // Save the OG state if it's not already a data URI (which would be our mod)
            if (!this.originalThemeHref && !currentHref.startsWith("data:")) {
                this.originalThemeHref = currentHref;
            }

            if (window.modSettings.customDefaultStyles !== false) {
                this.applyCustomDefaultTheme();
            } else if (this.originalThemeHref) {
                $themeLink.attr("href", this.originalThemeHref);
            }

            this.startReconnectWatcher();
            setupLoginExtras();

            messagehandler = new MessageHandler();
            broadcasthandler = new BroadcastHandler();
            messagehandler.register('BROADCAST', broadcasthandler.handle, broadcasthandler);
            messagehandler.register('BC', broadcasthandler.handle, broadcasthandler); // FM 13.5.7 name

            window.socket.ws.onmessage = function(message) {
                messagehandler.handle(message);
                window.socket.receive(message);
            }

            if (!modsocket) {
                modsocket = new ModSocket();
            }
            if (window.modSettings.serverConnection) {
                modsocket.connect();
            }
            this.setupGlobalOverrides();
        } else {
            setTimeout(() => {this.setupInterception()}, 100);
        }
    }
    applyCustomDefaultTheme(palette) {
        // Built from the saved colour scheme (or a palette passed in for a live preview)
        const css = buildCustomCss(palette || (window.modSettings && window.modSettings.palette));
        const dataUri = 'data:text/css;charset=utf-8,' + encodeURIComponent(css);
        $("head link[name='currentTheme']").attr("href", dataUri);
    }

    revertToOriginalTheme() {
        if (this.originalThemeHref) {
            $("head link[name='currentTheme']").attr("href", this.originalThemeHref);
        }
    }

    applyTextboxCss(css) {
        let styleTag = $("#flockmod-custom-css");
        if (!styleTag.length) {
            styleTag = $("<style id='flockmod-custom-css'>").appendTo("head");
        }
        styleTag.text(css);
    }

    removeTextboxCss() {
        $("#flockmod-custom-css").remove();
    }
    startReconnectWatcher() {
        let reconnecting = false;
        let lastReconnectTime = 0;
        
        // Tag the WebSocket instance to prevent double-hooking the onmessage handler
        const HOOK_TAG = 'isModHooked'; 

        setInterval(() => {
            const currentRoom = window.room;
            const currentSocket = window.socket;

            if (!currentRoom || !currentSocket) return;

            const ws = currentSocket.ws;
            
            // Success Condition & Hook Re-attachment 
            if (ws && ws.readyState === WebSocket.OPEN) {
                
                if (!ws[HOOK_TAG]) {
                    ws.onmessage = function (message) {
                        messagehandler.handle(message);
                        window.socket.receive(message);
                    };
                    ws[HOOK_TAG] = true; 
                }

                reconnecting = false;
                return;
            }

            // Wait for transitions (CONNECTING or CLOSING)
            if (ws && (ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CONNECTING)) {
                return;
            }

            // Room Validations 
            if (!currentRoom.name || currentRoom.name === "lobby" || currentRoom.loading === true) {
                return;
            }

            if (currentRoom.users && Object.keys(currentRoom.users).length === 0) {
                return;
            }

            // Attempt Reconnect 
            const now = Date.now();
            const cooldown = 10000; 
            const timeDiff = now - lastReconnectTime;

            if (!reconnecting && typeof currentSocket.connect === "function") {
                
                if (timeDiff >= cooldown || lastReconnectTime === 0) {
                    
                    reconnecting = true;
                    lastReconnectTime = now;

                    try {
                        currentSocket.connect();
                    } catch (err) {
                        console.error("[Mod Watcher] socket.connect() threw an error:", err);
                    }
                }
            }
        }, 100); 
    }

    setupGlobalOverrides() {

        setupUI();

        
        /*
        WIP
        
        this.homography = new window.Homography('projective');

        if (window.Resizer) {
            const OriginalResizer = window.Resizer;

            window.Resizer = class extends OriginalResizer {
                constructor(parent, zIndex) {
                    super(parent, zIndex);
                    this.hPoints = null; // Independent coordinates: [NW, NE, SE, SW]
                    this.srcSize = { w: 0, h: 0 };
                }

                show(rect, rotation) {

                    if (this.resizing) return;

                    this.position = { x: rect.x, y: rect.y };
                    this.srcSize = { w: rect.width, h: rect.height };
                    this.rotation = rotation;

                    // Initialize 4 corner points relative to the resizer's anchor (0,0)
                    this.hPoints = [
                        { x: 0, y: 0 },                   // 0: NW
                        { x: rect.width, y: 0 },          // 1: NE
                        { x: rect.width, y: rect.height }, // 2: SE
                        { x: 0, y: rect.height }          // 3: SW
                    ];

                    this.resizeContainer.show();
                    
                    // Hide the side handles (N, S, E, W) to force the user to use 
                    // the corners for the homography transform.
                    this.resizeContainer.find('.resizer-N, .resizer-S, .resizer-E, .resizer-W').hide();
                    
                    this.update();
                }

                update() {
                    if (!this.hPoints) return;

                    // Apply base position to the container
                    this.resizeContainer.css({
                        'left': this.position.x,
                        'top': this.position.y,
                        'width': this.srcSize.w,
                        'height': this.srcSize.h,
                        'transform-origin': '0 0',
                        'rotate': 'none' // Disable standard rotation
                    });


                    const src = [0, 0, this.srcSize.w, 0, this.srcSize.w, this.srcSize.h, 0, this.srcSize.h];
                    const dst = [];
                    this.hPoints.forEach(p => dst.push(p.x, p.y));

                    mod.homography.setReferencePoints(src, dst);
                    const m = mod.homography._transformMatrix;

                    if (m) {
                        // Map the 3x3 Homography matrix to CSS matrix3d (4x4 column-major)
                        const matrix3d = `matrix3d(${m[0]},${m[3]},0,${m[6]},${m[1]},${m[4]},0,${m[7]},0,0,1,0,${m[2]},${m[5]},0,${m[8]})`;
                        this.resizeContainer.css('transform', matrix3d);
                    }
                }

                onMouseMove(e) {
                    if (!this.resizing || !this.movingFrom) return;

                    const handleMap = { "NW": 0, "NE": 1, "SE": 2, "SW": 3 };
                    const idx = handleMap[this.movingFrom];

                    if (idx !== undefined) {
                        const offset = this.container.offset();
                        
                        // Track current mouse relative to our anchor
                        this.hPoints[idx].x = e.pageX - offset.left - this.position.x;
                        this.hPoints[idx].y = e.pageY - offset.top - this.position.y;

                        this.update();

                        // Fire event with a bounding box for app compatibility
                        const xs = this.hPoints.map(p => p.x), ys = this.hPoints.map(p => p.y);
                        const b = {
                            x: this.position.x + Math.min(...xs), y: this.position.y + Math.min(...ys),
                            w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys)
                        };

                        if (window.elementResizedEvent) {
                            $(this).triggerHandler(new elementResizedEvent(b.x, b.y, b.w, b.h, this.movingFrom).getEvent());
                        }
                    } else {
                        // Use original logic for handles like rotation
                        super.onMouseMove(e);
                    }
                }
            };
        }
        */

        const originalShowDialog = window.UI.dialogHandler.showDialog;
        window.UI.dialogHandler.showDialog = function(dialogName, ...args) {
            
            if (dialogName === "modD" && !this.dialogs["modD"]) {
                console.log("[Mod] Dialog doesn't exist, creating...");
                this.createDialog("modD");
            }
            
            return originalShowDialog.call(this, dialogName, ...args);
        };

        const waitForDialogHandler = () => {
            if (typeof window.UI === "undefined" || 
                typeof window.UI.dialogHandler === "undefined" || 
                typeof window.UI.dialogHandler.createDialog === "undefined" ||
                typeof Dialog === "undefined") {  // ADD THIS CHECK
                setTimeout(waitForDialogHandler, 100);
                return;
            }
            
            // Create the class NOW, when we know Dialog exists
            const ModsDialogInject = createModsDialogInjectClass();
            if (!ModsDialogInject) {
                console.error("Failed to create ModsDialogInject class");
                return;
            }

            // hideAll (lobby, disconnect) must never be stopped by the unsaved colours prompt
            const originalHideAll = window.UI.dialogHandler.hideAll;
            if (originalHideAll && !originalHideAll.__fmWrapped) {
                window.UI.dialogHandler.hideAll = function(...args) {
                    if (window.__fmPaletteDirty && window.__fmRestoreSavedTheme) window.__fmRestoreSavedTheme();
                    return originalHideAll.apply(this, args);
                };
                window.UI.dialogHandler.hideAll.__fmWrapped = true;
            }

            const originalCreateDialog = window.UI.dialogHandler.createDialog;

            window.UI.dialogHandler.createDialog = function(dialogName) {
                if (dialogName === "modD") {
                    const modsDialogInject = new ModsDialogInject(this.container);
                    this.dialogs[dialogName] = modsDialogInject;
                    modsDialogInject.form.attr("name", dialogName);

                    const handler = this;

                    $(modsDialogInject).on("dialogOpened", function() {
                        modsDialogInject.formHolder.css("z-index", ++handler.zindex);
                        handler.openedDialogs++;
                        if (this.blockBackground) {
                            handler.blockBackground(this.blockStyle, this.blockOpacity);
                        }
                        handler.activateDialog(this);
                        $(handler).triggerHandler(new dialogOpenedEvent(modsDialogInject.name).getEvent());
                    });

                    $(modsDialogInject).on("dialogClosed", function() {
                        // an unapplied colour preview must not outlive the dialog
                        if (window.__fmPaletteDirty && window.__fmRestoreSavedTheme) window.__fmRestoreSavedTheme();
                        handler.zindex--;
                        handler.openedDialogs--;
                        handler.deactivateDialogs();
                        // Same as FM 13.5.7's own close handler, plus a guard: getNextVisibleDialog()
                        // returns null when nothing else is open.
                        if (handler.openedDialogs <= 0) {
                            handler.unblockBackground();
                        } else {
                            const next = handler.getNextVisibleDialog();
                            if (next) handler.activateDialog(next);
                        }
                        $(handler).triggerHandler(new dialogClosedEvent(modsDialogInject.name).getEvent());
                    });

                    return modsDialogInject;
                }

                return originalCreateDialog.call(this, dialogName);
            };
        };

        waitForDialogHandler();



        this.originalRecommendedSync = window.UI.recommendedSync;

        window.UI.recommendedSync = function (syncList) {
            // Preserve async timing from original override
            setTimeout(() => {
                mod.handleRecommendedSync(this, syncList);
            }, 100);
        };

        const originalSetConnected = window.room.setConnected;
        window.room.setConnected = function(isConnected) {
            // A mirror guest is a hidden second connection: no mod features.
            if (window.flockMirrorGuest) return originalSetConnected.call(window.room, isConnected);
            if (isConnected) {
                mod.handleRoomConnected();
            } else {
                mod.handleRoomDisconnected();
            }
            originalSetConnected.call(window.room, isConnected);
        };
    }

    setupRoomOverrides(){

        

        const mod = this;
        const originalUpdateUser = window.UI.sidebar.userList.updateUser;

        // Override updateUser to give modded users a little crown in the user list
        window.UI.sidebar.userList.updateUser = function(user) {

            // Call original to build the row normally
            originalUpdateUser.call(this, user);

            // Find the user's row and the icon cell
            const $userRow = this.container.find(`tr[name="${user.username}"]`);
            const $iconCell = $userRow.find("td.text-center");

            if ($iconCell.length === 0) return;

            // Add or remove crown based on user.modded
            if (user.modded === true) {
                // Only append if it's not already there
                if ($iconCell.find(".mod-crown").length === 0) {
                    $iconCell.append('<div class="mod-crown userlistIcon">👑</div>');
                }
            }
            const isMirror = mod.markMirrorRow($userRow, user);
            if(user.troll === true && !isMirror){
                $userRow.addClass('troll');
            }
        };

        // Re-mark every row when the mirror guest connects or leaves
        if (!window.__flockMirrorRowsHooked) {
            window.__flockMirrorRowsHooked = true;
            window.addEventListener('flockmirrorguest', () => {
                try {
                    const list = window.UI.sidebar.userList;
                    Object.values(window.room.users).forEach(u => {
                        const $row = list.container.find(`tr[name="${u.username}"]`);
                        if (mod.markMirrorRow($row, u)) {
                            u.troll = false;
                            $row.removeClass('troll');
                        }
                    });
                } catch (e) {}
            });
        }
    }

    // Dims the user's own mirror guest row and labels it; returns whether this user is the guest
    markMirrorRow($row, user){
        const guest = typeof window.flockMirrorGuestName === 'function' ? window.flockMirrorGuestName() : null;
        const isMirror = !!guest && user.username === guest;
        $row.toggleClass('flock-mirror-guest', isMirror);
        if (isMirror) {
            $row.removeClass('troll');
            const $cell = $row.find('td').not('.text-center').first();
            if ($cell.length && $cell.find('.flock-mirror-guest-tag').length === 0) {
                $cell.append('<span class="flock-mirror-guest-tag">your mirror</span>');
            }
        } else {
            $row.find('.flock-mirror-guest-tag').remove();
        }
        return isMirror;
    }
    handleRecommendedSync(ui, syncList) {
        if (!Array.isArray(syncList) || syncList.length === 0) {
            return;
        }

        // The fastest-syncer ranking comes with the mod server; there is no separate setting for it.
        const useRanking = window.modSettings?.serverConnection === true;
        const users = this.room?.users;

        // The fastest syncers flockbridge has measured first, then modded users.
        const ordered = bridgeOrderSyncList(syncList, {
            speedOf: useRanking
                ? (name) => window.flockBridge.syncSpeed(name, !(users?.[name]?.uid > 0))
                : () => null,
            isModded: (name) => users?.[name]?.modded === true
        });
        syncList.splice(0, syncList.length, ...ordered);

        ui.firstSyncOrder = syncList;

        if (!this.firstSyncDone) {
            this.firstSyncDone = true;
            ui.trySync();
            return;
        }

        // ---- Subsequent syncs gated ----
        if (this.shouldResync === true) {
            ui.trySync();
        }
    }

    startConnectionMonitor() {
        if (this._connectionMonitor) return; // prevent duplicates

        this._connectionMonitor = setInterval(() => {
            // Not in a room → reset state
            if (!this.room?.name || this.room.name === "lobby") {
                this.lastDisconnectedTime = null;   
                this.shouldResync = false;
                return;
            }

            if (!this.room.connected) {
                if (this.lastDisconnectedTime === null) {
                    this.lastDisconnectedTime = Date.now();
                }

                // 20s disconnect threshold (matches original)
                if (Date.now() - this.lastDisconnectedTime > 20000) {
                    this.shouldResync = true;
                }
            } else {
                // Reconnected
                if (
                    this.lastDisconnectedTime !== null &&
                    Date.now() - this.lastDisconnectedTime <= 20000
                ) {
                    this.shouldResync = false;
                }

                this.lastDisconnectedTime = null;
            }
        }, 50);
    }
}

let mod = new ModHandler();


mod.setupInterception();



// Only create the class when Dialog is available
function createModsDialogInjectClass() {
    if (typeof Dialog === 'undefined') {
        console.error("Dialog class not available yet");
        return null;
    }

    return class ModsDialogInject extends Dialog {
        constructor(container) {
            super(container);

            this.icon = "fa-crown";
            this.caption = "Mod Settings";
            this.width = 700;
            this.height = 650;

            this.loadContent(`
              <div class="dialog-content" style="display: flex; height: 100%;">
                
                <div class="sidebar" style="
                  width: 150px;
                  background-color: var(--bs-tertiary-bg);
                  padding: 10px;
                  border-right: 1px solid var(--bs-border-color);
                ">
                  <div class="sidebar-options">

                    <button
                      name="settings"
                      class="subcontentOption"
                      data-subcontent="settings"
                      style="
                        display: block;
                        width: 100%;
                        background: none;
                        color: var(--bs-body-color);
                        border: none;
                        text-align: left;
                        padding: 10px;
                        font-size: 14px;
                        cursor: pointer;
                      ">
                      <i class="fa fa-cog"></i> Settings
                    </button>

                    <button
                      name="about"
                      class="subcontentOption"
                      data-subcontent="about"
                      style="
                        display: block;
                        width: 100%;
                        background: none;
                        color: var(--bs-body-color);
                        border: none;
                        text-align: left;
                        padding: 10px;
                        font-size: 14px;
                        cursor: pointer;
                      ">
                      <i class="fa fa-info-circle"></i> About
                    </button>

                  </div>
                  <button name="openZexiumMenu" class="dMenuSwitch">
                    <i class="fas fa-star"></i> Zexium mods
                  </button>
                </div>

                <div class="main-content" style="
                  flex: 1;
                  background-color: var(--bs-secondary-bg);
                  color: var(--bs-body-color);
                  padding: 20px;
                  overflow-y: auto;
                ">
                  <div class="subcontent"></div>
                </div>

              </div>
            `);

            this.attachEvents();
            this.loadPage("settings");
        }

        loadContent(content) {
            this.content.html(content);
        }

        // Closing with colour changes that were previewed but not applied asks first.
        hide() {
            if (this.active && window.__fmPaletteDirty && !this.__fmSkipGuard) {
                this.showUnsavedPrompt();
                return;
            }
            return super.hide(...arguments);
        }

        showUnsavedPrompt() {
            const _this = this;
            if (this.form.find(".fm-unsaved").length) return;
            const $bar = $(`
              <div class="fm-unsaved" style="position:absolute; left:12px; right:12px; bottom:12px; z-index:50; display:flex; align-items:center; gap:10px; flex-wrap:wrap; padding:10px 12px; border-radius:6px; background:var(--bs-secondary-bg); border:1px solid var(--fm-brand); color:var(--bs-body-color); box-shadow:0 4px 16px rgba(var(--fm-black-rgb, 0, 0, 0), 0.5);">
                <span style="flex:1 1 180px;">You have colour changes you haven't applied.</span>
                <button type="button" class="fm-unsaved-apply">Apply</button>
                <button type="button" class="fm-unsaved-discard">Discard</button>
                <button type="button" class="fm-unsaved-keep">Keep editing</button>
              </div>`);
            $bar.find("button").css({ padding: "5px 12px", borderRadius: "4px", border: "1px solid var(--bs-border-color)", background: "var(--bs-tertiary-bg)", color: "var(--bs-body-color)", cursor: "pointer" });
            $bar.find(".fm-unsaved-apply").css({ background: "var(--fm-brand)", borderColor: "var(--fm-brand)", color: "var(--fm-on-brand)" });
            const close = () => { $bar.remove(); _this.__fmSkipGuard = true; try { _this.hide(); } finally { _this.__fmSkipGuard = false; } };
            $bar.find(".fm-unsaved-apply").on("click", () => { this.content.find(".apply-button").trigger("click"); close(); });
            $bar.find(".fm-unsaved-discard").on("click", () => { if (window.__fmRestoreSavedTheme) window.__fmRestoreSavedTheme(); close(); });
            $bar.find(".fm-unsaved-keep").on("click", () => $bar.remove());
            if (this.form.css("position") === "static") this.form.css("position", "relative");
            this.form.append($bar);
        }

        attachEvents() {
            const _this = this;

            this.content.find('button[name="openZexiumMenu"]')
              .on(UI.pointerEvent("click"), function (event) {
                event.preventDefault();
                _this.hide();
                UI.dialogHandler.showDialog("mods");
              });

            this.content.find(".subcontentOption")
              .on(UI.pointerEvent("click"), function (event) {
                event.preventDefault();
                _this.loadPage($(this).data("subcontent"));
              });
        }

        loadPage(subcontent) {
            if (!subcontent) return;

            this.content.find(".subcontentOption")
              .css("background", "none");

            this.content.find(`.subcontentOption[data-subcontent="${subcontent}"]`)
              .css("background", "var(--bs-secondary)");

            this.loading(true);

            if (subcontent === "settings") {
              this.loadSubcontent(`
                <div class="settings fm-set">
                  <style>
                    .fm-set{
                      --fm-line: color-mix(in srgb, var(--bs-gray-700) 55%, transparent);
                      --fm-field: var(--fm-input);
                      color: var(--bs-body-color);
                      font-size: 13px;
                      font-weight: 400;
                      line-height: 1.4;
                    }
                    .fm-set .fm-set-h{
                      margin: 0 0 14px;
                      padding-bottom: 10px;
                      border-bottom: 1px solid var(--fm-line);
                      font-size: 18px;
                      font-weight: 600;
                      color: var(--fm-brand);
                    }
                    .fm-set .fm-set-grid{
                      display: grid;
                      grid-template-columns: 1fr 1fr;
                      gap: 12px;
                      margin-bottom: 12px;
                    }
                    .fm-set .fm-set-card{
                      background: var(--bs-tertiary-bg);
                      border: 1px solid var(--fm-line);
                      border-radius: 6px;
                      padding: 12px 14px;
                      margin-bottom: 12px;
                      min-width: 0;
                    }
                    .fm-set .fm-set-grid .fm-set-card{ margin-bottom: 0; }
                    .fm-set .fm-set-title{
                      display: flex;
                      align-items: center;
                      gap: 7px;
                      margin: 0 0 10px;
                      font-size: 11px;
                      font-weight: 700;
                      letter-spacing: 0.08em;
                      text-transform: uppercase;
                      color: var(--fm-brand);
                    }
                    .fm-set .fm-set-check{
                      display: flex;
                      align-items: center;
                      gap: 8px;
                      margin: 0 0 8px;
                      cursor: pointer;
                      font-weight: normal;
                      color: var(--bs-body-color);
                    }
                    .fm-set .fm-set-check input{
                      flex: 0 0 auto;
                      width: 15px;
                      height: 15px;
                      margin: 0;
                      accent-color: var(--fm-brand);
                      cursor: pointer;
                    }
                    .fm-set .troll-speed-row{
                      display: flex;
                      align-items: center;
                      gap: 8px;
                      margin: 0 0 8px 23px;
                      font-weight: normal;
                      color: var(--bs-body-color);
                    }
                    .fm-set .fm-set-unit{ color: var(--bs-secondary-color); }
                    .fm-set .fm-set-label{
                      display: block;
                      margin: 12px 0 6px;
                      font-size: 12px;
                      font-weight: 600;
                      color: var(--bs-secondary-color);
                    }
                    .fm-set .fm-set-row{
                      display: flex;
                      align-items: center;
                      gap: 8px;
                    }
                    .fm-set input[type="text"],
                    .fm-set input[type="number"],
                    .fm-set select,
                    .fm-set textarea{
                      box-sizing: border-box;
                      min-width: 0;
                      padding: 5px 8px;
                      background: var(--fm-field);
                      color: var(--bs-body-color);
                      border: 1px solid var(--fm-line);
                      border-radius: 4px;
                      font-size: 12px;
                      outline: none;
                    }
                    .fm-set input[type="number"]{ width: 84px; }
                    .fm-set input[type="text"]:focus,
                    .fm-set input[type="number"]:focus,
                    .fm-set select:focus,
                    .fm-set textarea:focus{
                      border-color: var(--fm-brand);
                      box-shadow: 0 0 0 2px color-mix(in srgb, var(--fm-brand) 30%, transparent);
                    }
                    .fm-set .fm-set-btn{
                      flex: 0 0 auto;
                      padding: 5px 12px;
                      background: var(--fm-raised);
                      color: var(--bs-body-color);
                      border: 1px solid var(--fm-line);
                      border-radius: 4px;
                      font-size: 12px;
                      cursor: pointer;
                    }
                    .fm-set .fm-set-btn:hover{ border-color: var(--fm-brand); }
                    .fm-set .fm-set-btn-main{
                      background: var(--fm-brand);
                      border-color: var(--fm-brand);
                      color: var(--fm-on-brand);
                    }
                    .fm-set .fm-set-btn-main:hover{ filter: brightness(1.1); }
                    .fm-set .fm-set-preset select{ flex: 1; }
                    .fm-set .fm-set-preset .fm-set-label{ margin: 0; }
                    .fm-set .fm-set-swatches{
                      display: grid;
                      grid-template-columns: repeat(5, minmax(0, 1fr));
                      gap: 8px;
                      margin-top: 10px;
                    }
                    .fm-set .fm-set-swatch{
                      display: flex;
                      flex-direction: column;
                      gap: 2px;
                      margin: 0;
                      padding: 6px;
                      background: var(--fm-field);
                      border: 1px solid var(--fm-line);
                      border-radius: 5px;
                      cursor: pointer;
                      font-weight: normal;
                    }
                    .fm-set .fm-set-swatch:hover{ border-color: var(--fm-brand); }
                    .fm-set .fm-set-swatch input[type="color"]{
                      width: 100%;
                      height: 28px;
                      margin: 0 0 4px;
                      padding: 0;
                      border: 1px solid var(--fm-line);
                      border-radius: 4px;
                      background: none;
                      cursor: pointer;
                    }
                    .fm-set .fm-set-swatch input[type="color"]::-webkit-color-swatch-wrapper{ padding: 0; }
                    .fm-set .fm-set-swatch input[type="color"]::-webkit-color-swatch{ border: none; border-radius: 3px; }
                    .fm-set .fm-set-swatch-name{ font-size: 12px; font-weight: 600; color: var(--bs-body-color); }
                    .fm-set .fm-set-hex{
                      font-family: var(--bs-font-monospace, monospace);
                      font-size: 11px;
                      color: var(--bs-secondary-color);
                    }
                    .fm-set .fm-set-preview{
                      display: flex;
                      align-items: center;
                      gap: 10px;
                      margin-top: 10px;
                      padding: 8px 10px;
                      border: 1px solid var(--fm-line);
                      border-radius: 5px;
                      font-size: 12px;
                    }
                    .fm-set .fm-set-pv-chip{
                      padding: 3px 9px;
                      border-radius: 4px;
                    }
                    .fm-set .fm-set-pv-btn{ font-weight: 600; }
                    .fm-set .fm-set-pv-link{ text-decoration: underline; }
                    .fm-set .fm-set-hint{
                      margin: 8px 0 0;
                      font-size: 12px;
                      color: var(--bs-secondary-color);
                    }
                    .fm-set ul.fm-set-hint{
                      margin: 4px 0 10px;
                      padding-left: 20px;
                    }
                    .fm-set .discord-group .fm-set-hint{ margin: 2px 0 0; }
                    .fm-set textarea{
                      display: block;
                      width: 100%;
                      height: 160px;
                      padding: 8px 10px;
                      font-family: var(--bs-font-monospace, monospace);
                      font-size: 12px;
                      resize: vertical;
                    }
                    .fm-set .fm-set-footer{
                      position: sticky;
                      bottom: -20px;
                      z-index: 1;
                      display: flex;
                      justify-content: flex-end;
                      align-items: center;
                      gap: 12px;
                      margin: 4px -20px -20px;
                      padding: 10px 20px;
                      background: var(--bs-secondary-bg);
                      border-top: 1px solid var(--fm-line);
                    }
                    .fm-set .apply-button{
                      padding: 8px 22px;
                      background-color: var(--fm-brand);
                      color: var(--fm-on-brand);
                      border: 1px solid var(--fm-brand);
                      border-radius: 4px;
                      font-size: 13px;
                      font-weight: 600;
                      cursor: pointer;
                    }
                    .fm-set .apply-button:hover{ filter: brightness(1.1); }
                  </style>

                  <h2 class="fm-set-h">Mod Settings</h2>

                  <div class="fm-set-grid">
                    <section class="fm-set-card">
                      <h3 class="fm-set-title"><i class="fa fa-plug"></i> Connection</h3>
                      <label class="fm-set-check">
                        <input type="checkbox" name="server-connection">
                        Connect to mod server
                      </label>
                      <ul class="fm-set-hint">
                        <li>Number of active users shown for some rooms</li>
                        <li>Crown (👑) next to all mod users in the user list</li>
                        <li>Always sync to the fastest user</li>
                      </ul>
                      <div class="discord-group">
                        <label class="fm-set-check">
                          <input type="checkbox" name="discord-status">
                          Show my activity on Discord
                        </label>
                        <p class="fm-set-hint">Does not show private room status/name.</p>
                      </div>
                    </section>

                    <section class="fm-set-card">
                      <h3 class="fm-set-title"><i class="fa fa-shield-halved"></i> Troll detection</h3>
                      <label class="fm-set-check">
                        <input type="checkbox" name="d-troll-detection">
                        Troll detection
                      </label>
                      <label class="troll-speed-row">
                        Speed limit
                        <input type="number" name="troll-speed-limit" min="500" max="50000" step="100">
                        <span class="fm-set-unit">px/s</span>
                      </label>
                      <label class="troll-quiet-row fm-set-check">
                        <input type="checkbox" name="troll-quiet-not-mod">
                        No troll ping if I'm not trusted
                      </label>
                    </section>
                  </div>

                  <section class="fm-set-card palette-group">
                    <h3 class="fm-set-title"><i class="fa fa-palette"></i> Theme and colours</h3>
                    <label class="fm-set-check">
                      <input type="checkbox" name="custom-default-styles">
                      Use the mod's theme
                    </label>
                    <div class="fm-set-row fm-set-preset">
                      <span class="fm-set-label">Preset</span>
                      <select name="palette-preset"></select>
                      <button type="button" class="palette-reset fm-set-btn">Reset</button>
                    </div>
                    <div class="fm-set-swatches">
                      <label class="fm-set-swatch">
                        <input type="color" name="palette-primary">
                        <span class="fm-set-swatch-name">Primary</span>
                        <span class="fm-set-hex" data-key="primary"></span>
                      </label>
                      <label class="fm-set-swatch">
                        <input type="color" name="palette-secondary">
                        <span class="fm-set-swatch-name">Secondary</span>
                        <span class="fm-set-hex" data-key="secondary"></span>
                      </label>
                      <label class="fm-set-swatch">
                        <input type="color" name="palette-tertiary">
                        <span class="fm-set-swatch-name">Tertiary</span>
                        <span class="fm-set-hex" data-key="tertiary"></span>
                      </label>
                      <label class="fm-set-swatch">
                        <input type="color" name="palette-accent">
                        <span class="fm-set-swatch-name">Accent</span>
                        <span class="fm-set-hex" data-key="accent"></span>
                      </label>
                      <label class="fm-set-swatch">
                        <input type="color" name="palette-text">
                        <span class="fm-set-swatch-name">Text</span>
                        <span class="fm-set-hex" data-key="text"></span>
                      </label>
                    </div>
                    <div class="fm-set-preview">
                      <span>Text</span>
                      <span class="fm-set-pv-link">Link</span>
                      <span class="fm-set-pv-chip fm-set-pv-panel">Panel</span>
                      <span class="fm-set-pv-chip fm-set-pv-raised">Raised</span>
                      <span class="fm-set-pv-chip fm-set-pv-btn">Button</span>
                    </div>
                  </section>

                  <section class="fm-set-card">
                    <h3 class="fm-set-title"><i class="fa fa-code"></i> Custom CSS</h3>
                    <label class="fm-set-check">
                      <input type="checkbox" name="custom-css">
                      Use my custom CSS
                    </label>
                    <textarea name="custom-css-input" placeholder="Paste your CSS here"></textarea>
                  </section>

                  <div class="fm-set-footer">
                    <button class="apply-button">Apply Settings</button>
                  </div>
                </div>
                `);

                if (window.modSettings) {
                    this.content.find("input[name='server-connection']")
                    .prop("checked", !!window.modSettings.serverConnection);

                    this.content.find("input[name='d-troll-detection']")
                    .prop("checked", window.modSettings.dTrollDetection !== false);
                    this.content.find("input[name='troll-speed-limit']")
                    .val(window.modSettings.trollSpeedLimit || 3000);
                    this.content.find("input[name='troll-quiet-not-mod']")
                    .prop("checked", window.modSettings.trollQuietNotMod !== false);
                    // the speed limit only applies to D's detector
                    const $detector = this.content.find("input[name='d-troll-detection']");
                    const toggleSpeedRow = () => this.content.find(".troll-speed-row, .troll-quiet-row").toggle($detector.prop("checked"));
                    $detector.off("change.troll").on("change.troll", toggleSpeedRow);
                    toggleSpeedRow();

                    this.content.find("input[name='discord-status']")
                    .prop("checked", window.modSettings.discordStatus !== false);

                    this.content.find("input[name='custom-css']")
                    .prop("checked", !!window.modSettings.customCssEnabled);

                    this.content.find("input[name='custom-default-styles']")
                    .prop("checked", !!window.modSettings.customDefaultStyles);

                    this.content.find("textarea[name='custom-css-input']")
                    .val(window.modSettings.customCss || "");
                }

                // Only the app has Discord. Added room frames have no Tauri object of their own.
                this.content.find(".discord-group").toggle(!!(window.__TAURI_INTERNALS__ ||
                    (window.flockRoomWorkspaceEmbedded && window.parent.__TAURI_INTERNALS__)));

                // Colour scheme: presets, five pickers, live preview. Apply Settings saves it.
                const paletteInputs = {};
                PALETTE_KEYS.forEach(k => { paletteInputs[k] = this.content.find("input[name='palette-" + k + "']"); });
                const $presetSelect = this.content.find("select[name='palette-preset']");
                const $themeCheck = this.content.find("input[name='custom-default-styles']");
                const $modGroup = $('<optgroup label="Mod themes"></optgroup>').appendTo($presetSelect);
                PALETTE_PRESETS.forEach(pr => $modGroup.append($("<option>").val(pr.id).text(pr.name)));
                $modGroup.append($("<option>").val("custom").text("Custom"));
                const $flockGroup = $('<optgroup label="FlockMod themes"></optgroup>').appendTo($presetSelect);
                FLOCK_THEMES.forEach(([id, name]) => $flockGroup.append($("<option>").val("fm:" + id).text(name)));
                // The FlockMod theme picked here, applied with Apply Settings.
                let pickedFlockTheme = null;
                const readPalette = () => {
                    const pal = {};
                    PALETTE_KEYS.forEach(k => { pal[k] = paletteInputs[k].val(); });
                    return normalizePalette(pal);
                };
                const syncPresetSelect = () => {
                    const cur = readPalette();
                    const hit = PALETTE_PRESETS.find(pr => PALETTE_KEYS.every(k => pr.palette[k] === cur[k]));
                    $presetSelect.val($themeCheck.prop("checked") ? (hit ? hit.id : "custom") : "fm:" + (pickedFlockTheme || flockThemePref()));
                    // hex labels under the swatches and the small preview strip
                    PALETTE_KEYS.forEach(k => this.content.find(".fm-set-hex[data-key='" + k + "']").text(cur[k]));
                    const $pv = this.content.find(".fm-set-preview");
                    $pv.css({ background: derivePalette(cur).bg, color: cur.text, borderColor: cur.tertiary });
                    $pv.find(".fm-set-pv-link").css("color", cur.accent);
                    $pv.find(".fm-set-pv-panel").css("background", cur.secondary);
                    $pv.find(".fm-set-pv-raised").css("background", cur.tertiary);
                    $pv.find(".fm-set-pv-btn").css({ background: cur.accent, color: derivePalette(cur).onP });
                };
                const setPaletteInputs = (pal) => {
                    PALETTE_KEYS.forEach(k => paletteInputs[k].val(pal[k]));
                    syncPresetSelect();
                };
                let previewWatch = null;
                const restoreSavedTheme = () => {
                    clearInterval(previewWatch); previewWatch = null;
                    pickedFlockTheme = null;
                    window.__fmPreviewThemeOff = false;
                    window.__fmPaletteDirty = false;
                    if (!window.modSettings) return;
                    applyPaletteVars(window.modSettings.palette);
                    if (window.modSettings.customDefaultStyles !== false) mod.applyCustomDefaultTheme();
                    else mod.revertToOriginalTheme();
                    // the pickers, hex labels and preview strip go back to the saved colours too
                    if (document.contains(this.content[0])) setPaletteInputs(normalizePalette(window.modSettings.palette));
                };
                window.__fmRestoreSavedTheme = restoreSavedTheme;
                const previewPalette = () => {
                    syncPresetSelect();
                    window.__fmPaletteDirty = true;
                    if (!previewWatch) previewWatch = setInterval(() => { if (!document.contains(this.content[0])) restoreSavedTheme(); }, 500);
                    applyPaletteVars(readPalette(), !!this.content.find("input[name='custom-default-styles']").prop("checked"));
                    if (this.content.find("input[name='custom-default-styles']").prop("checked")) {
                        mod.applyCustomDefaultTheme(readPalette());
                    }
                };
                setPaletteInputs(normalizePalette(window.modSettings && window.modSettings.palette));
                PALETTE_KEYS.forEach(k => paletteInputs[k].on("input", previewPalette));
                $presetSelect.on("change", () => {
                    const value = String($presetSelect.val() || "");
                    if (value.startsWith("fm:")) {
                        // A FlockMod theme: the mod's theme goes off, and the sheet previews until Apply.
                        pickedFlockTheme = value.slice(3);
                        window.__fmPreviewThemeOff = true;
                        $themeCheck.prop("checked", false);
                        $("head link[name='currentTheme']").attr("href", flockThemeHref(pickedFlockTheme));
                        previewPalette();
                        return;
                    }
                    pickedFlockTheme = null;
                    window.__fmPreviewThemeOff = false;
                    $themeCheck.prop("checked", true);
                    const pr = PALETTE_PRESETS.find(x => x.id === value);
                    if (pr) setPaletteInputs(pr.palette);
                    previewPalette();
                });
                $themeCheck.on("change", () => {
                    if ($themeCheck.prop("checked")) pickedFlockTheme = null;
                    syncPresetSelect();
                });
                this.content.find(".palette-reset").on("click", () => {
                    setPaletteInputs(FIRST_RUN_PALETTE);
                    previewPalette();
                });

                this.content.find(".apply-button").on("click", () => {
                    const serverConnection = this.content.find("input[name='server-connection']").prop("checked");
                    const dTrollDetection = this.content.find("input[name='d-troll-detection']").prop("checked");
                    const trollQuietNotMod = this.content.find("input[name='troll-quiet-not-mod']").prop("checked");
                    const discordStatus = this.content.find("input[name='discord-status']").prop("checked");
                    const customCssEnabled = this.content.find("input[name='custom-css']").prop("checked");
                    const customDefaultStyles = this.content.find("input[name='custom-default-styles']").prop("checked");
                    const customCssInput = this.content.find("textarea[name='custom-css-input']").val();
                    let trollSpeedLimit = parseInt(this.content.find("input[name='troll-speed-limit']").val(), 10);
                    if (!Number.isFinite(trollSpeedLimit)) trollSpeedLimit = 3000;
                    trollSpeedLimit = Math.min(50000, Math.max(500, trollSpeedLimit));

                    //Check if the server connection setting has just changed
                    const serverConnectionChanged = window.modSettings.serverConnection !== serverConnection;
                    window.modSettings ??= {};
                    Object.assign(window.modSettings, {
                        serverConnection,
                        dTrollDetection,
                        trollQuietNotMod,
                        discordStatus,
                        customCssEnabled,
                        customDefaultStyles,
                        customCss: customCssInput,
                        palette: readPalette(),
                        trollSpeedLimit
                    });

                    saveSettings(window.modSettings);
                    if (!customDefaultStyles && pickedFlockTheme && window.UI && UI.userPreferences) {
                        UI.userPreferences.setProperty("theme", pickedFlockTheme);
                        mod.originalThemeHref = flockThemeHref(pickedFlockTheme);
                    }
                    pickedFlockTheme = null;
                    window.__fmPreviewThemeOff = false;
                    applyPaletteVars(window.modSettings.palette, !!customDefaultStyles);
                    clearInterval(previewWatch); previewWatch = null;
                    window.__fmPaletteDirty = false;

                    if (serverConnectionChanged) {
                        if (serverConnection) {
                            // Connect to mod server
                            if (modsocket) {
                                modsocket.connect();
                            }
                        } else {
                            // Disconnect from mod server
                            if (modsocket) {
                                modsocket.disconnect();
                            }
                        }
                    }
                    // Apply/Remove Textbox CSS
                    if (customCssEnabled && customCssInput) {
                        this.applyCustomCss(customCssInput);
                    } else {
                        this.removeCustomCss();
                    }

                    // Apply/Remove Personal Dark Theme
                    if (customDefaultStyles) {
                        mod.applyCustomDefaultTheme();
                    } else {
                        mod.revertToOriginalTheme();
                    }

                    const btn = this.content.find(".apply-button");
                    const originalText = btn.text();
                    btn.text("✓ Applied!").css("background-color", "var(--bs-success)");
                    setTimeout(() => {
                        btn.text(originalText).css("background-color", "var(--fm-brand)");
                    }, 2000);
                });
            }

            if (subcontent === "about") {
              this.loadSubcontent(`
                <div class="about fm-about">
                  <style>
                    .fm-about{
                      --fm-line: color-mix(in srgb, var(--bs-gray-700) 55%, transparent);
                      color: var(--bs-secondary-color);
                      font-size: 13px;
                      font-weight: 400;
                      line-height: 1.55;
                    }
                    .fm-about .fm-about-head{
                      display: flex;
                      align-items: baseline;
                      justify-content: space-between;
                      gap: 12px;
                      margin: 0 0 14px;
                      padding-bottom: 10px;
                      border-bottom: 1px solid var(--fm-line);
                    }
                    .fm-about h2{
                      margin: 0;
                      font-size: 18px;
                      font-weight: 600;
                      color: var(--fm-brand);
                    }
                    .fm-about .fm-about-ver{
                      padding: 2px 9px;
                      border: 1px solid var(--fm-line);
                      border-radius: 999px;
                      font-size: 12px;
                      white-space: nowrap;
                      color: var(--bs-body-color);
                    }
                    .fm-about .fm-about-intro{
                      margin: 0 0 12px;
                      color: var(--bs-body-color);
                    }
                    .fm-about .fm-about-card{
                      margin-bottom: 12px;
                      padding: 12px 14px;
                      background: var(--bs-tertiary-bg);
                      border: 1px solid var(--fm-line);
                      border-radius: 6px;
                    }
                    .fm-about h3{
                      display: flex;
                      align-items: center;
                      gap: 7px;
                      margin: 0 0 8px;
                      font-size: 11px;
                      font-weight: 700;
                      letter-spacing: 0.08em;
                      text-transform: uppercase;
                      color: var(--fm-brand);
                    }
                    .fm-about ul{
                      margin: 0;
                      padding-left: 18px;
                    }
                    .fm-about li{ margin-bottom: 6px; }
                    .fm-about li:last-child{ margin-bottom: 0; }
                    .fm-about li::marker{ color: var(--fm-brand); }
                    .fm-about p{ margin: 0 0 8px; }
                    .fm-about p:last-child{ margin-bottom: 0; }
                    .fm-about strong{ color: var(--bs-body-color); font-weight: 600; }
                    .fm-about code{
                      padding: 0 5px;
                      background: var(--fm-input);
                      border: 1px solid var(--fm-line);
                      border-radius: 3px;
                      color: var(--bs-body-color);
                    }
                    .fm-about a{ color: var(--fm-brand); text-decoration: none; }
                    .fm-about a:hover{ text-decoration: underline; }
                  </style>

                  <div class="fm-about-head">
                    <h2>About This Mod</h2>
                    <span class="fm-about-ver">v${MOD_VERSION}</span>
                  </div>
                  <p class="fm-about-intro">
                    D's mod adds a few tools to FlockMod: drawing in several rooms at once, a mirror, troll alerts and a colour scheme you can change.
                  </p>

                  <section class="fm-about-card">
                    <h3><i class="fa fa-star"></i> Key Features</h3>
                    <ul>
                      <li>Draw in more than one room. Pick another room from Add room and its board sits next to yours on one workspace you can pan and zoom, with a chat tab for each room.</li>
                      <li>Mirror mode brings a second user named <code>.</code> into your room. It draws a flipped copy of your strokes as you make them, on a selected area or the whole board, and it can copy another user instead of you.</li>
                      <li>Troll detection highlights fast scribblers in the userlist and plays a sound (based on Zexium's mods). Flagged users are sorted to the top of the list. By default the sound only plays when you are a mod.</li>
                      <li>A colour scheme set by five colours: three background shades (primary, secondary and tertiary), an accent and the text. Dark and light presets are included.</li>
                      <li>A custom CSS box for your own changes to the page.</li>
                    </ul>
                  </section>

                  <section class="fm-about-card">
                    <h3><i class="fa fa-history"></i> Recent Updates</h3>
                    <ul>
                      <li>Links open in your default browser instead of a new FlockMod window.</li>
                      <li>The mod server is on from the start. Turn it off any time in Mod Settings.</li>
                      <li>Save your own brushes in the brush catalog. They go under "Yours", where you can rename or delete them.</li>
                      <li>With the mod's theme off, the mod's menus follow FlockMod's theme.</li>
                      <li>Mirror copies pen tilt and twist and mirrors the brush angle, so custom brushes look the same on the copy.</li>
                      <li>Esc closes chat.</li>
                      <li>The active counts stay on the welcome screen after you leave a room.</li>
                      <li>With several rooms open, the board under your pointer works as soon as you stop panning.</li>
                      <li>Works with FlockMod 13.5.12 and its new pen pressure, Stabilizer and custom brushes.</li>
                      <li>Discord status in the desktop app, with a Join room button for public rooms.</li>
                      <li>With the mod server on, the user list and join menu show how many people are active.</li>
                      <li>Mirror keeps one stroke when you draw past the edge of the area, and copies pen pressure.</li>
                      <li>Multiple rooms on one shared workspace, each with its own chat tab.</li>
                      <li>Mirror mode. With the Mirror panel open, drag the mirrored area to move it or drag its handles to resize it.</li>
                    </ul>
                  </section>

                  <section class="fm-about-card">
                    <h3><i class="fa fa-info-circle"></i> Technical Details</h3>
                    <p>
                      <strong>Version:</strong> ${MOD_VERSION}<br>
                      <strong>Mod Server Source Code:</strong>
                      <a href="https://github.com/devorous/flocksockets" target="_blank">github.com/devorous/flocksockets</a>
                    </p>
                  </section>

                  <section class="fm-about-card">
                    <h3><i class="fa fa-heart"></i> Thanks & Credits</h3>
                    <p>
                        Thanks to <strong>Zexium</strong> for foundational mod ideas,
                        connection monitoring, and troll detection logic.<br><br>
                        Thanks to <strong>Sphoon</strong> for his work deciphering the code of flockmod and implementing a number of bug fixes.
                    </p>
                  </section>
                </div>
              `);
            }

            this.loading(false);
        }

        loadSubcontent(content) {
            if (window.__fmPaletteDirty && window.__fmRestoreSavedTheme) window.__fmRestoreSavedTheme();
            this.content.find(".subcontent").html(content);
        }

        loading(state) {
            if (state) {
              this.content.find(".subcontent").html(
                "<div class='loading' style='color: var(--bs-body-color);'>Loading...</div>"
              );
            }
        }

        applyCustomCss(css) {
            let styleTag = $("#flockmod-custom-css");
            if (!styleTag.length) {
              styleTag = $("<style id='flockmod-custom-css'>").appendTo("head");
            }
            styleTag.text(css);
        }

        removeCustomCss() {
            $("#flockmod-custom-css").remove();
        }
    };
}


// Login window extras: a rank colour legend, and a one-time "disable the theme" hint.
const THEME_HINT_DISMISSED_KEY = "dThemeHintDismissed";
const RANK_LEGEND = [
    ["UU", "Unregistered"],
    ["RU", "Registered"],
    ["TU", "Trusted"],
    ["RM", "Moderator"],
    ["FM", "Full moderator"],
    ["LM", "Lead moderator"],
    ["RO", "Room owner"],
    ["GM", "Administrator"],
];
// The welcome screen's "From the gallery" grid shows these posts instead of FlockMod's picks (both builds).
const LOBBY_GALLERY = [
    ["1281551", "f8/f8d2e9ffc00149aaa6afc13fc9a81b07"],
    ["1181879", "a8/a8ea4470d2f3e106259fac91903150bc"],
    ["1177121", "ed/edfe2dcb5e19c5d46086731ee41966f3"],
    ["1168600", "8a/8a5aa348b4d9e46674763a6b62bd3a10"],
    ["1156278", "cc/cc067a27617024913fa2c6eeace18df7"],
    ["1152143", "c4/c40bb3c584fdb4022cfd224c45edb592"],
].map(([id, hash]) => ({
    url: "https://flockmod.com/gallery/post/view/" + id,
    thumb: "https://img.flockmod.com/thumbs/" + hash,
    author: "D"
}));

// Wraps the lobby backdrop's render once so every load, including a language change, uses LOBBY_GALLERY.
function swapLobbyGallery(backdrop) {
    if (!backdrop || typeof backdrop.render !== "function" || backdrop.render.flockGallery) return;
    const render = backdrop.render;
    backdrop.render = function () {
        if (this.data && typeof this.data === "object") this.data.gallery = LOBBY_GALLERY.map(item => ({ ...item }));
        return render.apply(this, arguments);
    };
    backdrop.render.flockGallery = true;
    if (backdrop.data) backdrop.render();
}

function setupLoginExtras() {
    const $login = $('.dialog[name="login"]').first();
    if (!$login.length) {
        setTimeout(setupLoginExtras, 200);
        return;
    }
    // both windows live in the dialogs' holder so they stack above the welcome backdrop
    const $holder = $login.parent().length ? $login.parent() : $("body");

    // rank colours: a tall window to the left of the login window, one rank per row
    let $legend = $(".dRankLegend");
    if (!$legend.length) {
        const rows = RANK_LEGEND.map(([rank, label]) =>
            `<div class="dRankItem dRank${rank}"><span class="dRankSwatch"></span>${label}</div>`
        ).join("");
        $legend = $(`<div class="dRankLegend"><div class="dRankLegendTitle">Rank colours</div>${rows}</div>`);
        $holder.append($legend);
    }

    // "hate this theme?" hint: a small window to the right, only while the theme is on, and
    // never again once closed
    let dismissed = false;
    try { dismissed = localStorage.getItem(THEME_HINT_DISMISSED_KEY) === "1"; } catch (e) {}
    let $hint = $(".dThemeHint");
    if (!dismissed && window.modSettings?.customDefaultStyles && !$hint.length) {
        $hint = $(`
            <div class="dThemeHint">
                <button type="button" class="dThemeHintClose" title="Don't show this again">&times;</button>
                Hate this default theme? <a href="#" class="dThemeHintDisable">Disable it</a>
            </div>`);
        const dismiss = () => {
            try { localStorage.setItem(THEME_HINT_DISMISSED_KEY, "1"); } catch (e) {}
            $hint.fadeOut(200, () => $hint.remove());
        };
        $hint.find(".dThemeHintClose").on("click", (e) => {
            e.preventDefault();
            dismiss();
        });
        $hint.find(".dThemeHintDisable").on("click", (e) => {
            e.preventDefault();
            window.modSettings.customDefaultStyles = false;
            saveSettings(window.modSettings);
            applyPaletteVars(window.modSettings.palette, false);
            mod.revertToOriginalTheme();
            dismiss();
        });
        $holder.append($hint);
    }

    swapLobbyGallery(window.UI?.loginDialog?.backdrop);

    // keep them beside the login window as it moves, and hidden while it is closed
    if (setupLoginExtras.follow) return;
    const GAP = 12;
    const place = () => {
        const visible = $login.is(":visible") && !$login.hasClass("dialogInvisible");
        const $l = $(".dRankLegend"), $h = $(".dThemeHint");
        if (!visible) {
            $l.hide();
            $h.hide();
            return;
        }
        let r = $login[0].getBoundingClientRect();
        // 13.5.12's gallery column (.lobbyRight) sits behind a centred login window; slide the
        // window (and the legend with it) left to clear it, unless the user has dragged it away.
        const side = document.querySelector(".lobbyRight");
        const centred = Math.abs(r.left - (window.innerWidth - r.width) / 2) < 3;
        if (side && side.offsetParent && (centred || Math.round(r.left) === place.nudged)) {
            const s = side.getBoundingClientRect();
            const minLeft = ($l.outerWidth() || 150) + GAP + 8;
            const centre = (window.innerWidth - r.width) / 2;
            const left = Math.round(Math.max(minLeft, Math.min(centre, s.left - GAP - r.width)));
            if (left !== Math.round(r.left)) {
                $login.css("left", left + "px");
                place.nudged = left;
                r = $login[0].getBoundingClientRect();
            }
        }
        if ($l.length) {
            const w = $l.outerWidth() || 150;
            // left of the window, or below its left edge when the screen is too narrow
            $l.css(r.left - GAP - w >= 8 ? { left: r.left - GAP - w, top: r.top } : { left: r.left, top: r.bottom + GAP }).show();
        }
        if ($h.length) {
            const w = $h.outerWidth() || 220;
            $h.css(r.right + GAP + w <= window.innerWidth - 8 ? { left: r.right + GAP, top: r.top } : { left: Math.max(8, r.right - w), top: r.bottom + GAP }).show();
        }
    };
    place();
    setupLoginExtras.follow = setInterval(place, 300);
}

// A short wiggle on the crown button (on joining a room).
function wiggleCrown() {
    const $icon = $('a[name="modSettings"] i');
    if (!$icon.length) return;
    $icon.removeClass("dCrownWiggle");
    void $icon[0].offsetWidth; // restart the animation if it is already running
    $icon.addClass("dCrownWiggle");
    $icon.one("animationend", () => $icon.removeClass("dCrownWiggle"));
}

function setupUI() {
    // Wait for jQuery to be available
    if (typeof $ === 'undefined') {
        setTimeout(setupUI, 100);
        return;
    }

    const buttonConfig = {
        name: 'modSettings',
        icon: 'fa-crown',
        param: 'Mod Settings'
    };
    const buttonSelector = `a[name="${buttonConfig.name}"]`;

    if($(buttonSelector).length > 0){
        console.log("Mod button already exists");
        return;
    }

    const newButtonHTML = `
        <li class="nav-item" data-tooltipcallback="tooltipShortcut" data-tooltipparam="${buttonConfig.param}">
            <a name="${buttonConfig.name}" class="nav-link" href="#">
                <i style="color: var(--fm-brand)" class="fas ${buttonConfig.icon}"></i>
                <span class="d-lg-none">
                    <span data-i18n="tooltip.lbl${buttonConfig.param}"></span>
                </span>
            </a>
        </li>
    `;

    const $targetContainer = $('.navbar-nav.topbarButtons'); 

    if ($targetContainer.length) {
        $targetContainer.prepend(newButtonHTML);

        // Zexium's mod menu gets a button to the D menu at the bottom of its sidebar
        $(document).on('click', '.dialog[name="mods"] button[name="openDMenu"]', function(e) {
            e.preventDefault();
            UI.dialogHandler.hideDialog("mods");
            UI.dialogHandler.showDialog("modD");
        });
        const addDMenuButton = () => {
            const $sidebar = $('.dialog[name="mods"] .sidebar');
            if ($sidebar.length && !$sidebar.find('button[name="openDMenu"]').length) {
                $sidebar.append('<button name="openDMenu" class="dMenuSwitch"><i class="fas fa-crown"></i> D mod settings</button>');
            }
        };
        addDMenuButton();
        $(UI.dialogHandler).on('dialogOpened', function(e) {
            if (e.name === 'mods') addDMenuButton();
        });

        // animate the crown and point at it until it is first clicked
        const $crownItem = $(buttonSelector).closest('li');
        const $crownIcon = $(buttonSelector).find('i');
        $crownItem.css('position', 'relative');
        $crownIcon.addClass('dCrownAnimate');
        const $hint = $('<div class="dCrownHint">Change D mod settings here</div>');
        $crownItem.append($hint);
        const dismissHint = () => {
            $hint.addClass('dCrownHintOut');
            setTimeout(() => $hint.remove(), 600);
        };
        const hintTimer = setTimeout(dismissHint, 8000);

        $(document).on('click', buttonSelector, function(e) {
            e.preventDefault();
            clearTimeout(hintTimer);
            dismissHint();
            $crownIcon.removeClass('dCrownAnimate');
            UI.dialogHandler.showDialog("modD");
        });
    } else {
        console.error('Target container not found - retrying...');
        setTimeout(setupUI, 100);
    }
}





class MessageHandler{
    /* Example commands include
    JOINED
    LEFT
    INTHEROOM
    BROADCAST
    IMG
    CHATMSG
    */
    constructor(){
        this.handlers = new Map();  
    }
    register(command, callback, context){
        if(!this.handlers.has(command)){
            this.handlers.set(command, []);
        }
        this.handlers.get(command).push({callback, context});
    }
    unregister(command, context){
        if (this.handlers.has(command)){
            const handlers = this.handlers.get(command);
            this.handlers.set(command, handlers.filter(h => h.context !== context));
        }
    }
    handle(message){
        // FM 13.5.7 can send gzipped "GZ:" frames; socket.decode handles those. Never throw here,
        // or the socket.receive call after us in the onmessage wrapper gets skipped.
        let json = null;
        try {
            if (typeof socket.decode === "function") {
                json = socket.decode(message.data, socket.encryption)
                    || socket.decode(message.data, socket.encryption === "rot13" ? "none" : "rot13");
            } else {
                json = JSON.parse(decryptMessage(message.data, socket.encryption));
            }
        } catch (e) {
            return;
        }
        if (!json) return;
        if (this.handlers.has(json.command)){
            const handlers = this.handlers.get(json.command);

            handlers.forEach(({callback, context}) =>{
                callback.call(context, json);
            });
        }
    }
}

class BroadcastHandler {
    constructor() {
        this.handlers = new Map();

        this.broadcastTypes = {
            PEN_DOWN: 'Pd',
            PEN_UP:   'Pu',
            PEN_MOVE: 'Pm',
            PEN_HIDE: 'Phi',
            PEN_SHOW: 'Psh',
            BRUSH_CHANGE: 'Bch',
        };
    }

    register(broadcastType, callback, context) {
        if (!this.handlers.has(broadcastType)) {
            this.handlers.set(broadcastType, []);
        }
        this.handlers.get(broadcastType).push({ callback, context });
    }

    unregister(broadcastType, context) {
        if (this.handlers.has(broadcastType)) {
            const handlers = this.handlers.get(broadcastType);
            this.handlers.set(broadcastType, handlers.filter(h => h.context !== context));
        }
    }

    handle(message) {
        const type = message.action; // Assuming first element is type
        
        // Dispatch to all registered handlers for this type
        if (this.handlers.has(type)) {
            const handlers = this.handlers.get(type);
            handlers.forEach(({ callback, context }) => {
                callback.call(context, message, message);
            });
        }
    }
}

class ActionHandler {
    constructor(message) {

    }
    parse_action(action) {
        switch (action.type) {
            case 'vote':
                break;
            case 'nominate':
                break;
        }
    }
}




class DrawgameChatCommands {
    constructor(messageHandler) {
        messageHandler?.register('CHATMSG', this.onChatMessage, this);
    }

    onChatMessage(message) {
        if (message.message.split("")[0] === "!") {
            this.handleCommand(message.message, message.from, message.chattype || "room");
            console.log("Action: ", message.message);
        }
    }

    handleCommand(message, username, chattype) {
        const parts = message.trim().split(/\s+/);
        const command = parts[0].toLowerCase();
        const args = parts.slice(1);
        switch (command) {
            case '!vote':
                if (args.length > 0) {
                    const vote = args[0];
                    if (drawgame && drawgame.voteManager) {
                        drawgame.voteManager.addVote(vote, username, chattype);
                    }
                } else {
                    drawbot.send_pm(username, "Usage: !vote <option>");
                }
                break;

            case '!nominate':
                if (args.length > 0) {
                    const nomination = args.join(" ");
                    if (drawgame) {
                        drawgame.nominate(username, nomination);
                        drawbot.send_pm(username, `Nominated: ${nomination}`);
                    }
                } else {
                    drawbot.send_pm(username, "Usage: !nominate <theme>");
                }
                break;

            default:
                console.log("Unknown command:", command);
        }
    }
}

class TrollMonitor{
    constructor(){
        this.users = new Map();
        this.pollingInterval = null;
        this.pollingFrequency = 40; //ms

        this.GRIEF_SPEED_THRESHOLD = 3000; // pixels per second
        this.SAFE_SPEED_THRESHOLD = 2000;
        this.IDLE_TIMEOUT = 10000;
        this.PEN_SILENCE = 1500;        // ms with no pen message before a pen counts as up      

        // Logging setup
        this.logs = [];
        this.loggingInterval = null;
        this.logFrequency = 50; // Log every 50ms
        this.saveInterval = null;
        this.saveFrequency = 50000; // Save every 60 seconds (1 minute)
           

        messagehandler.register('JOINED', this.handleJoin, this);
        messagehandler.register('LEFT', this.handleLeft, this);
        broadcasthandler.register('Pd', this.handlePenDown, this);
        broadcasthandler.register('Pu', this.handlePenUp, this);
        broadcasthandler.register('Pm', this.handlePenMove, this);
        broadcasthandler.register('Bch', this.handleBrushChange, this);
        this.hookSurfaces();
    }

    // Pen moves don't reliably reach the raw socket hook (they can arrive batched), so also
    // listen where FlockMod itself draws a remote user's stroke: PenSurface.penDown/penMove/penUp.
    hookSurfaces(){
        if (typeof PenSurface === 'undefined' || PenSurface.prototype.__trollHooked) return;
        PenSurface.prototype.__trollHooked = true;
        const monitor = this;
        const findName = (surface) => {
            if (surface.isMyself || !window.room) return null;
            for (const u of Object.values(window.room.users)) {
                if (u.surface === surface) return u.username;
            }
            return null;
        };
        const wrap = (method, penDown) => {
            const orig = PenSurface.prototype[method];
            PenSurface.prototype[method] = function(x, y){
                try {
                    const name = findName(this);
                    if (name && monitor.users.has(name) && !monitor.isMirrorGuest(name)) {
                        if (penDown === true) monitor.startStroke(name, {x: x, y: y});
                        else {
                            if (penDown === false) monitor.users.get(name).penDown = false;
                            monitor.storePosition(name, {x: x, y: y});
                        }
                    }
                } catch (e) {}
                return orig.apply(this, arguments);
            };
        };
        wrap('penDown', true);
        wrap('penMove');
        wrap('penUp', false);
    }

    handleJoin(message){
        setTimeout(()=>{
            const user = room.users[message.username];
            // Gone already if they left within the delay.
            if (user) this.addUser(user);
        }, 200)
        
    }
    handleLeft(message){
        setTimeout(()=>{
            this.removeUser(message.username);
        }, 200)
        
    }
    handlePenUp(message){
        let username = message.from;
        if(this.users.has(username)){
            this.users.get(username).penDown = false;
            this.storePosition(username, message);
        }
    }
    handlePenDown(message){
        let username = message.from;
        this.startStroke(username, message);
    }
    // New stroke: measure from the pen-down point, so the jump from where the cursor last was isn't counted
    startStroke(username, message){
        const user = this.users.get(username);
        if(!user || this.isMirrorGuest(username)) return;
        user.penDown = true;
        this.storePosition(username, message);
        if(user.netPosition){
            user.lastPosition = {x: user.netPosition.x, y: user.netPosition.y, time: Date.now()};
        }
    }
    handlePenMove(message){
        this.storePosition(message.from, message);
    }
    // FlockMod only writes a remote user's surface.cursor.x/y on SYNC, not on each pen move,
    // so the poller reads the position from the Pd/Pm/Pu broadcasts instead.
    storePosition(username, message){
        const user = this.users.get(username);
        if(!user || this.isMirrorGuest(username)) return;
        const x = Number(message.x);
        const y = Number(message.y);
        if(Number.isFinite(x) && Number.isFinite(y)){
            user.netPosition = {x: x, y: y};
            user.lastNetTime = Date.now();
        }
    }
    handleBrushChange(message){
        let username = message.from;
        let tool = message.brush;
        if(this.users.has(username)){
            this.users.get(username).tool = tool;
        }
    }
    addUser(user){
        let username = user.username;
        if(!this.users.has(username)){
            this.users.set(username, {
                isRanked: (user.rank != 'UU' && user.rank != 'RU'),
                penDown: false,
                averageSpeed: 0,
                currentSpeed: 0,
                trollPotential: 0,
                tool: user.surface.brushHandler.currentBrush,
                size: user.surface.brushHandler.brush.options.size.value,
                joinTime: Date.now(),
                timeInRoom: 0,
                lastUpdate: Date.now(),
                lastPosition: null,
                speedSamples: []
            });
        }
    }

    removeUser(username){
        this.users.delete(username);
    }

    getUsers(){
        let users = Object.values(window.room.users);
        for(let i=0; i< users.length; i++){
             this.addUser(users[i]);
        }
        this.startPolling();
        // this.startLogging(); // Start logging when monitoring begins
    }
    
    removeUsers(){
        this.users = new Map();
        this.stopPolling();
        this.stopLogging(); // Stop logging when monitoring ends
    }
    
    updateTool(username, tool, size){
        const user = this.users.get(username);
        if (user) {
            user.tool = tool;
            user.size = size;
            this.calculate(user);
        }
    }

    updatePosition(username, x, y){
        const user = this.users.get(username);
        if(!user || this.isMirrorGuest(username)) return;
        // A lost pen up (erase, clear, lag) must not leave the pen "down" and the row flagged for good
        if(user.penDown && user.lastNetTime && Date.now() - user.lastNetTime > this.PEN_SILENCE){
            user.penDown = false;
        }
        
        const currentTime = Date.now();
        
        // Calculate speed if we have a previous position
        if(user.lastPosition){
            const dx = x - user.lastPosition.x;
            const dy = y - user.lastPosition.y;
            const distance = Math.sqrt(dx * dx + dy * dy);
            
            const timeDiff = (currentTime - user.lastPosition.time) / 1000; // Convert to seconds
            
            // Only calculate speed if time has passed and there's movement
            if(timeDiff > 0){
                // Hover moves (pen up) count as 0, so cursor travel before a click isn't scored as drawing
                // One sample is capped at twice the limit, so a single network burst or lag spike can't flag
                // anyone on its own; sustained fast drawing still averages above the limit.
                const cap = 2 * (Number((window.modSettings || {}).trollSpeedLimit) > 0 ? Number(window.modSettings.trollSpeedLimit) : this.GRIEF_SPEED_THRESHOLD);
                const speed = user.penDown ? Math.min(distance / timeDiff, cap) : 0; // pixels per second
                user.speedSamples.push(speed);
                
                // Keep only last 20 speed samples
                if(user.speedSamples.length > 20){
                    user.speedSamples.shift();
                }
                
                // Calculate average speed (average of all stored samples)
                if(user.speedSamples.length > 0){
                    const totalSpeed = user.speedSamples.reduce((sum, s) => sum + s, 0);
                    user.averageSpeed = totalSpeed / user.speedSamples.length;
                }
                
                // Calculate current speed (average of last 3 samples)
                if(user.speedSamples.length >= 2){
                    const recentCount = Math.min(3, user.speedSamples.length);
                    const recentSpeeds = user.speedSamples.slice(-recentCount);
                    const recentTotal = recentSpeeds.reduce((sum, s) => sum + s, 0);
                    user.currentSpeed = recentTotal / recentCount;
                } else if(user.speedSamples.length === 1){
                    // If we only have one sample, use it as current speed
                    user.currentSpeed = user.speedSamples[0];
                }
            }
        } 
        
        // Update last position and timestamp
        user.lastPosition = {x: x, y: y, time: currentTime};
        user.lastUpdate = currentTime;
        
        // Recalculate troll potential with updated speeds
        this.calculate(username);
    }

    // Userlist row for a name, without building a selector from it (names can contain quotes)
    trollRow(username){
        return $("tr").filter(function(){ return this.getAttribute("name") === username; });
    }

    // No ping while the user's own rank is below Trusted User and the setting (trollQuietNotMod) is on.
    // The row still flags; only the sound is muted. Unknown own rank: don't mute.
    quietRoom(){
        const settings = window.modSettings || {};
        if(settings.trollQuietNotMod === false) return false;
        const me = window.room && window.room.myself;
        if(!me || !me.rank) return false;
        return !["TU", "RM", "FM", "LM", "RO", "GM"].includes(me.rank);
    }

    // The user's own mirror guest (see room-workspace.js) is never judged as a troll
    isMirrorGuest(username){
        try {
            return !!username && typeof window.flockMirrorGuestName === 'function' && window.flockMirrorGuestName() === username;
        } catch (e) { return false; }
    }

    calculate(username){
        const user = this.users.get(username);
        if (!user) return;
        let userObj = Object.values(room.users).find(u => u.username === username);
        if (!userObj) return;

        if (this.isMirrorGuest(username)) {
            if (user.dFlagged || userObj.troll) {
                this.trollRow(username).removeClass('troll');
                userObj.troll = false;
                user.dFlagged = false;
            }
            return;
        }

        // D's box on: D's detector runs (Zexium's steps aside in flockmod.js)
        const settings = window.modSettings || {};
        const active = settings.dTrollDetection !== false;
        const griefSpeed = Number(settings.trollSpeedLimit) > 0 ? Number(settings.trollSpeedLimit) : this.GRIEF_SPEED_THRESHOLD;
        const safeSpeed = griefSpeed * (this.SAFE_SPEED_THRESHOLD / this.GRIEF_SPEED_THRESHOLD);

        if(!active){
            // switched away from D's: clear only the flags D set, leave Zexium's alone
            if(user.dFlagged){
                this.trollRow(username).removeClass('troll');
                userObj.troll = false;
                user.dFlagged = false;
            }
        } else if(user.penDown && user.speedSamples.length >= 15 && user.averageSpeed > griefSpeed && (user.tool != "selection") && (!user.isRanked)){
            //Troll threshhold
            if(!user.dFlagged){
                console.log("TROLL DETECTED: ", username);
                if(!this.quietRoom()) customSound.play();
            }
            user.dFlagged = true;
            userObj.troll = true;
            let usertr = this.trollRow(username);
            usertr.addClass('troll');
        }
        if(user.averageSpeed < safeSpeed){
            // Start timing if not already timing
            if(!user.slowStartTime){
                user.slowStartTime = Date.now();
            }

            let slowTime = Date.now() - user.slowStartTime;
            if(slowTime >= this.IDLE_TIMEOUT && user.dFlagged){
                let usertr = this.trollRow(username);
                usertr.removeClass('troll');
                userObj.troll = false;
                user.dFlagged = false;
            }
        } else {
            // Reset the timer when speed goes above threshold
            user.slowStartTime = null;
        }

        let potential = 0;

        // Calculate time in room (in seconds)
        const timeInRoomSeconds = (Date.now() - user.joinTime) / 1000;
        const fiveMinutes = 300; // seconds

        // Most suspicious when they first join
        if (timeInRoomSeconds < fiveMinutes) {
            const newUserScore = 50 * (1 - (timeInRoomSeconds / fiveMinutes));
            potential += newUserScore;
        }

        // Speed is the most important behavioral indicator
        if (user.speedSamples.length >= 10) {
            let speedScore = 0;
            
            // High average speed
            if (user.averageSpeed > 4000) {
                speedScore += 40;
            } else if (user.averageSpeed > 3000) {
                speedScore += 20;
            }
            
            // Speed burst detection
            const speedRatio = user.currentSpeed / Math.max(user.averageSpeed, 1);
            if (speedRatio > 3) {
                speedScore += 15;
            } else if (speedRatio > 2) {
                speedScore += 10;
            } else if (speedRatio > 1.5) {
                speedScore += 5;
            }
            

            
            potential += speedScore;
        }

        let toolScore = 0;
        
        // Large brush size while drawing
        if (user.penDown && user.size > 20) {
            toolScore += 20;
        } else if (user.penDown && user.size > 10) {
            toolScore += 10;
        } else if (user.size > 40) {
            toolScore += 10;
        } else if (user.size > 20) {
            toolScore += 5;
        }
        
        // Eraser usage
        if (user.tool === 'eraser') {
            toolScore += 10;
        }
        
        potential += toolScore;

        if (user.penDown && user.speedSamples.length >= 10) {
            if (user.currentSpeed > 3000) {
                potential += 40;
            } else if (user.currentSpeed > 2000) {
                potential += 20;
            } else if (user.currentSpeed > 1000) {
                potential += 10;
            }
        }
        
        user.trollPotential = Math.round(potential);
    }

    // Helper method for variance calculation
    calculateVariance(samples) {
        if (samples.length === 0) return 0;
        
        const mean = samples.reduce((sum, val) => sum + val, 0) / samples.length;
        const squaredDiffs = samples.map(val => Math.pow(val - mean, 2));
        const variance = squaredDiffs.reduce((sum, val) => sum + val, 0) / samples.length;
        
        return variance;
    }

    getUser(username){
        return this.users.get(username);
    }

    getSorted(){
        return Array.from(this.users.entries())
            .sort((a,b) => b[1].trollPotential - a[1].trollPotential);
    }

    startPolling(){
        if(this.pollingInterval) return; // Already running
        
        this.pollingInterval = setInterval(() => {
            this.pollAllPositions();
        }, this.pollingFrequency);
    }
    
    stopPolling(){
        if(this.pollingInterval){
            clearInterval(this.pollingInterval);
            this.pollingInterval = null;
        }
    }
    
    pollAllPositions(){
        for(let [username, userData] of this.users){
            const user = window.room.users[username];
            
            if(user && user.surface){
                // Prefer the broadcast position; fall back to the cursor (set on SYNC)
                let pos = userData.netPosition;
                if (!pos && Number.isFinite(user.surface.cursor.x) && Number.isFinite(user.surface.cursor.y)){
                    pos = {x: user.surface.cursor.x, y: user.surface.cursor.y};
                }
                // No position yet: skip, so the first real one isn't measured as a jump from 0,0
                if (!pos) continue;
                this.updatePosition(username, pos.x, pos.y);
            }
        }
    }
    
    // ========== LOGGING FUNCTIONS ==========
    
    startLogging(){
        if(this.loggingInterval) return; // Already running
        
        // Log data at specified frequency
        this.loggingInterval = setInterval(() => {
            this.captureSnapshot();
        }, this.logFrequency);
        
        // Save logs to file at specified frequency
        this.saveInterval = setInterval(() => {
            this.saveLogsToFile();
        }, this.saveFrequency);
        
        console.log('Logging started: capturing every', this.logFrequency, 'ms, saving every', this.saveFrequency / 1000, 'seconds');
    }
    
    stopLogging(){
        if(this.loggingInterval){
            clearInterval(this.loggingInterval);
            this.loggingInterval = null;
            console.log('Logging stopped');
        }
        if(this.saveInterval){
            clearInterval(this.saveInterval);
            this.saveInterval = null;
        }
        
        // Save any remaining logs before stopping
        if(this.logs.length > 0){
            this.saveLogsToFile();
        }
    }
    
    captureSnapshot(){
        const timestamp = Date.now();
        const snapshot = {
            timestamp: timestamp,
            timestampISO: new Date(timestamp).toISOString(),
            users: {}
        };
        
        for(let [username, userData] of this.users){
            snapshot.users[username] = {
                currentSpeed: userData.currentSpeed,
                averageSpeed: userData.averageSpeed,
                trollPotential: userData.trollPotential,
                tool: userData.tool,
                size: userData.size,
                penDown: userData.penDown, 
                position: userData.lastPosition ? {
                    x: userData.lastPosition.x,
                    y: userData.lastPosition.y
                } : null,
                speedSampleCount: userData.speedSamples.length,
                isRanked: userData.isRanked
            };
        }
        
        this.logs.push(snapshot);
    }
    
    saveLogsToFile(){
        if(this.logs.length === 0){
            console.log('No logs to save');
            return;
        }
        
        const logData = {
            sessionStart: this.logs[0].timestamp,
            sessionEnd: this.logs[this.logs.length - 1].timestamp,
            totalSnapshots: this.logs.length,
            captureFrequency: this.logFrequency,
            data: this.logs
        };
        
        const jsonString = JSON.stringify(logData, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `troll-monitor-log-${timestamp}.json`;
        
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
        console.log(`Saved ${this.logs.length} snapshots to ${filename}`);
        
        // Clear logs after saving
        this.logs = [];
    }
    
    // Manual save function
    saveLogsNow(){
        this.saveLogsToFile();
    }
    
    // Get current log stats
    getLogStats(){
        return {
            totalSnapshots: this.logs.length,
            memoryUsageApprox: JSON.stringify(this.logs).length / 1024, // KB
            oldestSnapshot: this.logs.length > 0 ? new Date(this.logs[0].timestamp).toISOString() : null,
            newestSnapshot: this.logs.length > 0 ? new Date(this.logs[this.logs.length - 1].timestamp).toISOString() : null
        };
    }
}


class Drawbot {
    constructor() {
        this.animate = true;
        this.animationDelay = 15;
        this.board = window.room.board
        this.boardHeight = window.room.board.canvasHeight;
        this.boardWidth = window.room.board.canvasWidth;
        this.users = window.room.users;
        this.socket = window.socket;

        this.select_toolbar = $(".floatingToolbar")[0];
        this.clear_button = this.select_toolbar.children[0];
        this.fill_button = this.select_toolbar.children[1];
        this.save_button = this.select_toolbar.children[4];

        // Helper functions for drawing actions (bound to myself)
        this.pd = (x, y) => room.myself.surface.penDown(x, y);
        this.pm = (x, y) => room.myself.surface.penMove(x, y);
        this.pu = (x, y) => room.myself.surface.penUp(x, y);
        this.pcl = () => room.myself.surface.penCancel();
        this.psh = () => room.myself.surface.penShow();
        this.phi = () => room.myself.surface.penHide();

        this.cch = (color) => room.myself.surface.setColor(color);
        this.bch = (brush) => room.myself.surface.setBrush(brush);
        this.bop = (option, value) => room.myself.surface.setBrushOption(option, value);
        this.upm = (status) => room.myself.surface.setUploadMode(status);
        this.sic = (x, y, width, height, rotation) => room.myself.surface.drawSilhouette(x, y, width, height, rotation);
        this.la = (layer) => room.myself.surface.setCurrentLayer(layer);
        this.kp = (key) => room.myself.surface.keyPress(key);
        this.mfd = (code) => room.myself.surface.modifierDown(code);
        this.mfu = (code) => room.myself.surface.modifierUp(code);
        this.brp = (parameters, brush) => room.myself.surface.brushParameter(parameters, brush);
        this.uch = (newname) => room.myself.changeUsername(newname);
        this.sch = (status) => room.myself.changeStatus(status);
        this.ich = (status) => room.myself.changeInactive(status);
        this.dch = (inputDevice) => room.myself.changeInputDevice(inputDevice);
    }

    send_msg(type, name, msg) {
        let socketMessage = {
            command: "USERSET", // FM 13.5.7 (was USERFUNCTIONS / option: "CHAT")
            action: "Chat",
            chattype: type,
            chatname: name,
            message: msg
        };

        this.socket.send(JSON.stringify(socketMessage));
    }
    send_pm(user, msg) {
        this.send_msg("user", user, msg);
    }

    send_chat(msg) {
        this.send_msg("room", "public", msg);
    }

    stopAnim() {
        this.animate = false;
    }

    async resetAnim() {
        this.animate = false;
        await this.wait(100);
        this.animate = true;
    }

    // Returns a promise that resolves after ms milliseconds
    async wait(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    setDelay(ms) {
        if (typeof ms === 'number' && ms >= 0) {
            this.animationDelay = ms;
            console.log(`Animation delay set to ${this.animationDelay}ms`);
        } else {
            console.warn("Invalid delay value. Please provide a non-negative number.");
        }
    }

    // Kept logic as requested, but marked async to allow awaiting in chains
    async click(x, y) {
        this.pd(x, y);
        this.pu(x, y);
    }

    async change_size(size) {
        this.bop("size", size);
    }

    async change_colour(colour) {
        this.cch(colour);
    }

    async create_text(text, x, y) {
        this.bch("text");
        this.pm(x, y);
        await this.click(x, y); // Await incase click needs time

        for (let key of text) {
            let ascii = key.charCodeAt(0)
            this.kp(ascii);
        }
        await this.wait(5);
        await this.click(x, y);
        this.bch("pen");
    }

    async draw_rect(size, x1, x2, y1, y2, color = SEMANTIC_COLOURS.ink.black) {
        this.cch(color);
        this.bop("size", size);
        this.bch("rect");

        this.pd(x1, y1);
        await this.wait(2); // Necessary pause for start of shape

        this.pm(x2, y2);
        await this.wait(2); // Necessary pause for end of shape

        this.pu(x2, y2);
    }

    // Integrated save_rect here to fix scope issues
    async save_rect(x1, x2, y1, y2) {
        this.psh();
        this.bch("selection");
        this.pm(x1, y1);
        this.pd(x1, y1);
        this.pm(x2, y1);
        this.pm(x2, y2);
        this.pm(x1, y2);
        this.pu();
        this.phi();

        // Click the built-in save button in the toolbar
        this.save_button.click();

        // Wait for the Flockmod popup to appear
        await this.wait(500);
        $('a[name="saveGallery"]').click(); // The "Save to Gallery" button

        // Wait for the save to register
        await this.wait(800);
        $('div[name="save"] a.closeButton').click(); // Close the popup
    }

    async fill_rect(x1, x2, y1, y2) {
        //this.psh();

        this.bch("selection");

        // Ensure tool switch registers
        await this.wait(10);

        this.pm(x1, y1);
        this.pd(x1, y1);
        this.pu(x1, y1);
        this.pd(x1, y1);
        this.pm(x2, y1);
        this.pm(x2, y2);
        this.pm(x1, y2);
        this.pm(x1, y1);
        this.pu();
        this.phi();

        await this.wait(20); // Wait for selection to finalize
        this.fill_button.click();
        await this.wait(10);
    }

    async clear_rect(x1, x2, y1, y2) {

        this.bch("selection");
        // Ensure tool switch registers
        await this.wait(10);

        this.pm(x1, y1);
        this.pd(x1, y1);
        this.pu(x1, y1);
        this.pd(x1, y1);
        this.pm(x2, y1);
        this.pm(x2, y2);
        this.pm(x1, y2);
        this.pm(x1, y1);
        this.pu();
        this.phi();

        await this.wait(20); // Wait for selection to finalize
        this.clear_button.click();
        await this.wait(10);
    }


    async draw_grid(size, x1, x2, y1, y2, rows, cols, delay = 15) {
        let x_step = (x2 - x1) / rows;
        let y_step = (y2 - y1) / cols;

        // Draw border
        await this.draw_rect(size, x1, x2, y1, y2);
        await this.wait(delay);

        // Draw vertical lines
        for (let i = 1; i < rows; i++) {
            let x_start = x1 + x_step * i;
            let x_end = x_start + x_step;

            await this.draw_rect(size, x_start, x_end, y1, y2);
            await this.wait(delay);
        }

        // Draw horizontal lines
        for (let j = 1; j < cols; j++) {
            let y_start = y1 + y_step * j;
            let y_end = y_start + y_step;

            await this.draw_rect(size, x1, x2, y_start, y_end);
            await this.wait(delay);
        }
    }

    async draw_line(size, x1, y1, x2, y2, color = SEMANTIC_COLOURS.ink.black) {
        this.cch(color);
        this.bop("size", size);
        this.bch("pen");

        this.pd(x1, y1);
        await this.wait(2);

        this.pm(x2, y2);
        await this.wait(2);

        this.pu(x2, y2);
    }

    // Generic grid repeater: splits (x1,x2,y1,y2) into rows x cols cells and
    // calls patternFn(cx1, cx2, cy1, cy2, row, col) for each one, in the same
    // loop-and-wait style as draw_grid. patternFn is called with `this` bound
    // to this Drawbot, so it can use draw_rect/draw_line/fill_rect/etc.
    async repeat_pattern(x1, x2, y1, y2, rows, cols, patternFn, delay = 15) {
        let x_step = (x2 - x1) / cols;
        let y_step = (y2 - y1) / rows;

        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                if (!this.animate) return;

                let cx1 = x1 + col * x_step;
                let cx2 = cx1 + x_step;
                let cy1 = y1 + row * y_step;
                let cy2 = cy1 + y_step;

                await patternFn.call(this, cx1, cx2, cy1, cy2, row, col);
                await this.wait(delay);
            }
        }
    }

    async draw_checkerboard(x1, x2, y1, y2, rows, cols, color1 = SEMANTIC_COLOURS.ink.black, color2 = SEMANTIC_COLOURS.ink.white, delay = 15) {
        await this.repeat_pattern(x1, x2, y1, y2, rows, cols, async function(cx1, cx2, cy1, cy2, row, col) {
            let color = (row + col) % 2 === 0 ? color1 : color2;
            this.cch(color);
            await this.fill_rect(cx1, cx2, cy1, cy2);
        }, delay);
    }

    async draw_concentric_rects(size, cx, cy, count, spacing, colors = [SEMANTIC_COLOURS.ink.black], delay = 15) {
        for (let i = 0; i < count; i++) {
            if (!this.animate) return;

            let half = spacing * (i + 1);
            let color = colors[i % colors.length];

            await this.draw_rect(size, cx - half, cx + half, cy - half, cy + half, color);
            await this.wait(delay);
        }
    }

    async draw_radial_burst(size, cx, cy, radius, spokes, color = SEMANTIC_COLOURS.ink.black, delay = 15) {
        for (let i = 0; i < spokes; i++) {
            if (!this.animate) return;

            let angle = (2 * Math.PI * i) / spokes;
            let x2 = cx + Math.cos(angle) * radius;
            let y2 = cy + Math.sin(angle) * radius;

            await this.draw_line(size, cx, cy, x2, y2, color);
            await this.wait(delay);
        }
    }

    async draw_spiral(size, cx, cy, loops = 4, pointsPerLoop = 24, growth = 5, color = SEMANTIC_COLOURS.ink.black, delay = 5) {
        this.cch(color);
        this.bop("size", size);
        this.bch("pen");

        let prevX = cx;
        let prevY = cy;
        this.pd(prevX, prevY);
        await this.wait(2);

        let totalPoints = loops * pointsPerLoop;
        for (let i = 1; i <= totalPoints; i++) {
            if (!this.animate) break;

            let angle = (2 * Math.PI * i) / pointsPerLoop;
            let radius = growth * (i / pointsPerLoop);
            let x = cx + Math.cos(angle) * radius;
            let y = cy + Math.sin(angle) * radius;

            this.pm(x, y);
            await this.wait(delay);

            prevX = x;
            prevY = y;
        }

        this.pu(prevX, prevY);
    }

    randomColor() {
        return "#" + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0");
    }

    randInt(min, max) {
        return Math.floor(Math.random() * (max - min + 1)) + min;
    }

    // Cycles randomly through all the pattern methods above, forever, with
    // randomized positions/sizes/colours. Stop it with drawbot.stopAnim().
    async chaos(delay = 15) {
        this.animate = true;
        const kinds = ["checkerboard", "concentric", "burst", "spiral", "field"];

        while (this.animate) {
            let kind = kinds[this.randInt(0, kinds.length - 1)];
            let cx = this.randInt(100, this.boardWidth - 100);
            let cy = this.randInt(100, this.boardHeight - 100);
            let color1 = this.randomColor();
            let color2 = this.randomColor();
            let color3 = this.randomColor();

            switch (kind) {
                case "checkerboard":
                    await this.draw_checkerboard(
                        0, this.boardWidth, 0, this.boardHeight,
                        this.randInt(3, 8), this.randInt(3, 8),
                        color1, color2, delay
                    );
                    break;

                case "concentric":
                    await this.draw_concentric_rects(
                        this.randInt(2, 10), cx, cy,
                        this.randInt(4, 10), this.randInt(20, 60),
                        [color1, color2, color3], delay
                    );
                    break;

                case "burst":
                    await this.draw_radial_burst(
                        this.randInt(2, 8), cx, cy,
                        this.randInt(100, 300), this.randInt(8, 32),
                        color1, delay
                    );
                    break;

                case "spiral":
                    await this.draw_spiral(
                        this.randInt(2, 6), cx, cy,
                        this.randInt(2, 6), this.randInt(12, 36), this.randInt(20, 60),
                        color1, Math.max(1, Math.floor(delay / 3))
                    );
                    break;

                case "field":
                    await this.draw_pattern_field(
                        0, this.boardWidth, 0, this.boardHeight,
                        this.randInt(2, 4), this.randInt(2, 5),
                        async function(fx, fy) {
                            if (Math.random() < 0.5) {
                                await this.draw_spiral(2, fx, fy, this.randInt(1, 3), 16, this.randInt(15, 30), this.randomColor(), 3);
                            } else {
                                await this.draw_radial_burst(2, fx, fy, this.randInt(30, 80), this.randInt(6, 12), this.randomColor(), 3);
                            }
                        }, delay
                    );
                    break;
            }

            if (!this.animate) break;

            await this.wait(delay * 4);
            await this.clear_rect(0, this.boardWidth, 0, this.boardHeight);
            await this.wait(delay * 2);
        }
    }

    // Repeats any pattern function (e.g. draw_spiral, draw_radial_burst) at
    // evenly spaced centre points across a region, cycling through colours.
    async draw_pattern_field(x1, x2, y1, y2, rows, cols, patternFn, delay = 15) {
        await this.repeat_pattern(x1, x2, y1, y2, rows, cols, async function(cx1, cx2, cy1, cy2, row, col) {
            let cx = (cx1 + cx2) / 2;
            let cy = (cy1 + cy2) / 2;
            await patternFn.call(this, cx, cy, row, col);
        }, delay);
    }

    async strobe(delay) {
        while (this.animate) {
            this.psh();
            await this.wait(delay);
            this.phi();
            await this.wait(delay);
        }
    }

    async rainbow() {
        while (this.animate) {
            await this.wait(this.animationDelay);
            let color = room.myself.surface.drawColor;
            let r, g, b;

            if (color.split("")[0] === "#") {
                let rgb = hex2rgb(color);
                r = rgb.r;
                g = rgb.g;
                b = rgb.b;
            } else {
                let rgbMatch = color.match(/\d+/g);
                r = parseInt(rgbMatch[0]);
                g = parseInt(rgbMatch[1]);
                b = parseInt(rgbMatch[2]);
            }

            let hsv = rgb2hsv(r, g, b);
            hsv.h += 1;
            if (hsv.h > 360) {
                hsv.h = hsv.h - 360;
            }

            let newrgb = hsv2rgb(hsv.h, hsv.s, hsv.v);
            let newcolor = `rgb(${newrgb.r}, ${newrgb.g}, ${newrgb.b})`
            let hex = rgb2hex(newcolor);
            this.cch(hex);
        }
    }

    async dvd(startx = null, starty = null, size = null, speed = null, boardHeight = this.boardHeight, boardWidth = this.boardWidth) {
        if (startx === null) {
            startx = Math.floor(Math.random() * (boardWidth - 50 + 1)) + 50;
        }
        if (starty === null) {
            starty = Math.floor(Math.random() * (boardHeight - 50 + 1)) + 50;
        }
        if (size === null) {
            size = Math.floor(Math.random() * (40 - 10 + 1)) + 10;
        }
        if (speed === null) {
            speed = Math.floor(Math.random() * (12 - 5 + 1)) + 5;
        }

        this.bop("size", size);
        this.psh();
        this.pm(startx, starty);

        let angle = Math.random() * 2 * Math.PI;
        let vx = Math.cos(angle) * speed;
        let vy = Math.sin(angle) * speed;
        let x = startx;
        let y = starty;

        while (this.animate) {
            if (x + vx + size / 2 > boardWidth || x + vx - size / 2 < 0) {
                vx = -vx;
            }
            if (y + vy + size / 2 > boardHeight || y + vy - size / 2 < 0) {
                vy = -vy;
            }

            x += vx;
            y += vy;
            x = Math.max(size / 2, Math.min(x, boardWidth - size / 2));
            y = Math.max(size / 2, Math.min(y, boardHeight - size / 2));

            await this.wait(this.animationDelay);
            this.pm(x, y);
        }
    }
}


class Timer {
    constructor(x, y, callback = () => {}) {
        this.x = x;
        this.y = y;
        this.intervalId = null;
        this.remainingTime = 0;
        this.callback = callback;
        this.isRunning = false;

        // Calculate dimensions for clearing
        this.labelWidth = 250;
        this.timerWidth = 80;
        this.height = 40;
    }

    async start(duration) {
        if (this.isRunning) {
            this.stop();
        }

        this.remainingTime = duration;
        this.isRunning = true;

        await this.drawTimerLabel();
        await this.updateDisplay();

        this.intervalId = setInterval(async () => {
            this.remainingTime--;
            if (this.remainingTime >= 0) {
                await this.updateDisplay();
            } else {
                this.stop();
                this.callback();
            }
        }, 1000);
    }

    stop() {
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
            this.isRunning = false;
        }
    }

    async drawTimerLabel() {
        // Clear the label area first
        await drawbot.draw_rect(40, this.x + 10, this.x + 60, this.y - 20, this.y + 18, SEMANTIC_COLOURS.ink.black);

        await drawbot.change_colour(SEMANTIC_COLOURS.ink.white);
        await drawbot.change_size(20);
        await drawbot.create_text("Time Remaining:", this.x - 235, this.y - 2);
    }

    async updateDisplay() {
        // Clear the timer display area
        await drawbot.draw_rect(40, this.x + 10, this.x + 60, this.y - 20, this.y + 18, SEMANTIC_COLOURS.ink.black);

        // Calculate time
        let minutes = Math.floor(this.remainingTime / 60);
        let seconds = this.remainingTime % 60;

        // Format seconds with leading zero
        let secondsStr = seconds < 10 ? "0" + seconds : seconds.toString();

        // Set color based on time remaining
        if (this.remainingTime < 60) {
            await drawbot.change_colour(SEMANTIC_COLOURS.ink.red); // Red for last minute
        } else {
            await drawbot.change_colour(SEMANTIC_COLOURS.ink.white); // White otherwise
        }

        await drawbot.change_size(20);

        let text = `${minutes}:${secondsStr}`;
        await drawbot.create_text(text, this.x + 15, this.y);
    }

    async clear() {
        this.stop();

        // Clear both label and timer areas
        await drawbot.cch(SEMANTIC_COLOURS.ink.black);
        await drawbot.fill_rect(
            this.x - this.labelWidth,
            this.x + this.timerWidth,
            this.y - 20,
            this.y + 18
        );
    }
}

class Drawgame {
    constructor(x1, x2, y1, y2, config = {}) {
        this.round = 0;
        this.x1 = x1;
        this.x2 = x2;
        this.y1 = y1;
        this.y2 = y2;
        this.config = {
            minPlayers: 4,
            nominationTime: 10,
            voteTime: 10,
            roundLength: 20,
            ...config
        };
        this.cols = 0;
        this.rows = 0;
        this.max_users = 0;
        this.prev_max_users = 0;
        this.xStep = 0;
        this.yStep = 0;
        this.headheight = 60;
        this.theme = "";
        this.userList = [];
        this.num_users = 0;
        this.prev_users = 0;
        this.nominations = {};
        this.timer = null;
        this.voteManager = new VoteManager();
        this.continue = true;
        this.themes = ["a butterfly", "a house", "a mushroom", "a waterfall", "a bicycle", "a fireplace", "a garden", "a coastline", "a chicken", "a balloon", "a tree", "fire", "a riverbank", "a market", "a meadow", "a lighthouse", "a road", "a vineyard", "a windmill", "a pier", "a field", "a pond", "a street", "a picnic spot", "a flower", "a waterfall", "a bridge", "an orchard", "a city park", "a stream", "a flower shop", "a lakeside dock", "a cafe", "a barn", "a city square", "a vineyard", "a beach boardwalk", "a town carnival", "a dark alley", "a cloud", "treasure", "a worm", "an apple", "a pillow", "a cactus", "a bird", "a hopping frog", "a dog", "a bee", "a basketball", "a rainbow", "a shiny beetle", "a campfire", "a candle", "a puddle", "a butterfly", "a rocket", "a flowing river", "a mountain", "a lion", "a eagle", "a glowing firefly", "a car", "a caterpillar", "a parrot", "a cricket", "a wolf", "a mouse", "a treasure", "a castle", "a dragon", "a pirate", "a robot", "a unicorn", "space", "magic", "a wizard", "an adventure", "a fairy", "a monster", "a superhero", "a ninja", "an alien", "a dinosaur", "an explorer", "a mermaid", "a knight", "a vampire", "a zoo", "a jungle", "an ocean", "a forest", "a desert", "a mountain", "a volcano", "an island", "a planet", "a moon", "a star", "a comet", "a galaxy", "a robot", "a machine", "a castle", "a fortress", "a laboratory", "an invention", "a factory", "a lion", "a tiger", "an elephant", "a dolphin", "a penguin", "a kangaroo", "a giraffe", "a zebra", "a monkey", "a bear", "a whale", "a falcon", "a rabbit", "a snake", "a crocodile", "a shark", "a parrot", "a fox", "a deer", "a cheetah", "a hippo", "a llama", "a seal", "a bat", "a moose", "a tortoise", "a platypus", "a jellyfish", "a sloth", "a bison"];
    }

    async start() {
        this.continue = true;
        while (this.continue) {
            try {
                this.round++;
                await this.setupGrid();
                await this.nominationPhase();
                await this.themeVotingPhase();
                await this.drawingPhase();
                await this.votingPhase();
                await this.announceWinners();
                drawbot.send_chat("Resetting in 10 seconds...");
                await this.delay(10000);
            } catch (error) {
                console.error("Error in game flow:", error);
                drawbot.send_chat("An error occurred. The game will restart.");
                await this.delay(5000);
            }
        }
    }

    stop() {
        this.continue = false;
        drawbot.send_chat("Game cancelled; last round!");
        if (this.timer) {
            this.timer.stop();
        }
    }

    async setupGrid() {
        this.updateUserList();
        this.calculateGridDimensions();
        this.max_users = this.cols * this.rows;

        // Draw Border first
        await this.drawGameBorder();
        console.log("Round:", this.round);

        if (this.round == 1) {
            // First round: Just draw grid and names
            await this.drawGrid();
            await this.drawUsernames();
        }

        if (this.round > 1) {
            if (this.max_users != this.prev_max_users) {
                // Grid size changed: Save board -> Wait -> Clear -> Redraw
                console.log("Grid size has changed, redrawing grid...");
                drawbot.send_chat("Grid size changed, board will be erased in 15 seconds.");
                drawbot.send_chat("The current board will be saved automatically.");

                await drawbot.save_rect(0, 1920, 0, 1080);
                await this.delay(15000);
                await drawbot.clear_rect(0, 1920, this.y1 + this.headheight, 1080);
                await this.drawGrid();
                await this.drawUsernames();
            } else {
                await this.drawUsernames();
                await this.drawGrid();
            }
        } else {
            await this.drawUsernames();
            await this.drawGrid();
        }

        this.prev_users = this.num_users;
        this.prev_max_users = this.cols * this.rows;
    }

    updateUserList() {
        try {
            this.userList = Object.values(drawbot.users)
                .filter(user => user && user.username)
                .map(user => user.username);

            this.num_users = this.userList.length + 1; // +1 for Free Space
        } catch (error) {
            console.error("Error updating user list:", error);
            this.userList = [];
            this.num_users = 1;
        }
    }

    calculateGridDimensions() {
        let total = Math.max(this.num_users, this.config.minPlayers);
        this.cols = Math.ceil(Math.sqrt(total));
        this.rows = Math.ceil(total / this.cols);
        this.xStep = (this.x2 - this.x1) / this.rows;
        this.yStep = (this.y2 - (this.y1 + this.headheight)) / this.cols;
    }

    async drawGameBorder() {
        await drawbot.draw_rect(50, this.x1, this.x2, this.y1, this.y1 + 40, SEMANTIC_COLOURS.ink.black);
        await drawbot.change_colour(SEMANTIC_COLOURS.ink.white);
        await drawbot.change_size(20);
        await drawbot.create_text(`Round ${this.round}`, this.x1 + 420, this.y1 + 26);
        await drawbot.create_text("DrawGame", this.x2 - 220, this.y1 + 26);
    }

    async drawGrid() {
        await drawbot.draw_grid(8, this.x1, this.x2, this.y1 + this.headheight, this.y2, this.rows, this.cols);
    }

    async drawUsernames() {
        await drawbot.change_colour(SEMANTIC_COLOURS.ink.black);
        await drawbot.change_size(8);
        let total = Math.max(this.num_users, this.config.minPlayers);
        let index = 0;

        for (let i = 0; i < this.cols; i++) {
            for (let j = 0; j < this.rows; j++) {
                let name;
                if (index < this.userList.length) {
                    name = this.userList[index];
                } else {
                    name = "Free Space";
                }

                await drawbot.wait(20);

                await drawbot.clear_rect(
                    this.x1 + j * this.xStep + 4,
                    this.x1 + j * this.xStep + 30 + name.length * 8,
                    this.y1 + this.headheight + i * this.yStep + 5,
                    this.y1 + this.headheight + i * this.yStep + 25
                );
                await drawbot.wait(20);
                await drawbot.create_text(
                    name,
                    this.x1 + 5 + j * this.xStep,
                    this.y1 + 15 + this.headheight + i * this.yStep
                );
                await drawbot.wait(20);
                index++;
            }
        }
    }

    async nominationPhase() {
        drawbot.send_chat(`Nominate a drawing theme using !nominate <theme> (${this.config.nominationTime}s remaining)`);
        await this.delay(this.config.nominationTime * 500);
        drawbot.send_chat(`${this.config.nominationTime / 2} seconds remaining...`);
        await this.delay(this.config.nominationTime * 500);
    }

    async themeVotingPhase() {
        const options = this.prepareThemeOptions();
        this.voteManager.startVote("theme", "D", options, this.config.voteTime);
        await this.delay(this.config.voteTime * 1000);
        await this.announceTheme();
    }

    prepareThemeOptions() {
        let noms = Object.values(this.nominations);
        const letters = ["A", "B", "C", "D", "E", "F"];
        const options = {};
        const rands = new Set();

        noms.forEach((nom, i) => {
            if (i < letters.length) {
                options[letters[i]] = nom;
            }
        });

        while (Object.keys(options).length < Math.min(6, Math.max(4, noms.length))) {
            let randi;
            do {
                randi = Math.floor(Math.random() * this.themes.length);
            } while (rands.has(randi) || this.themes.length === 0);

            if (this.themes.length === 0) break; // Safety check

            rands.add(randi);
            options[letters[Object.keys(options).length]] = this.themes[randi];
        }
        return options;
    }

    async announceTheme() {
        const winners = this.voteManager.winners;
        const theme = winners.length > 1 ? winners[Math.floor(Math.random() * winners.length)] : winners[0];
        drawbot.send_chat(`The next theme is ${theme}!`);
        await this.setTheme("Draw " + theme);
    }

    async drawingPhase() {
        this.nominations = {};

        // Create and start timer with callback
        this.timer = new Timer(
            this.x1 + (this.x2 - this.x1) * 0.17,
            this.y1 + 26,
            () => {
                console.log("Drawing phase complete!");
            }
        );

        // AWAIT the timer start so it draws before continuing
        await this.timer.start(this.config.roundLength);

        // Simple delay instead of redundant loop
        // Send reminders at specific intervals
        const warningTimes = [60, 30];
        let elapsed = 0;

        while (elapsed < this.config.roundLength) {
            await this.delay(1000);
            elapsed++;

            const remaining = this.config.roundLength - elapsed;
            if (warningTimes.includes(remaining)) {
                drawbot.send_chat(`${remaining} seconds remaining!`);
            }
        }

        // Clean up timer
        if (this.timer) {
            await this.timer.clear();
        }
    }

    async votingPhase() {
        this.voteManager.startVote("drawgame", "D", this.userList, this.config.voteTime);
        await this.delay(this.config.voteTime * 1000);
    }

    async announceWinners() {
        const winners = this.voteManager.winners;

        if (winners.length > 1) {
            drawbot.send_chat("It's a tie!");
            drawbot.send_chat(`The winners are: ${winners.join(" and ")}!`);
        } else {
            drawbot.send_chat(`The winner is ${winners[0]}!`);
        }

        const voteCountStr = JSON.stringify(this.voteManager.voteCounts)
            .replace(/[\{\}"]/g, '')
            .replace(/,/g, ', ');
        drawbot.send_chat(voteCountStr);

        // Highlight winners one by one
        for (const winner of winners) {
            await this.highlightWinner(winner);
        }
    }

    async highlightWinner(user) {
        const index = this.userList.indexOf(user);
        if (index !== -1) {
            const row = index % this.rows;
            const col = Math.floor(index / this.rows);

            let extra = col === 0 ? 1 : 0;
            let x1 = this.x1 + row * this.xStep;
            let x2 = this.x1 + (row + 1) * this.xStep;
            let y1 = this.y1 + this.headheight + col * this.yStep + extra;
            let y2 = this.y1 + this.headheight + (col + 1) * this.yStep;

            await drawbot.draw_rect(8, x1, x2, y1, y2, SEMANTIC_COLOURS.ink.yellow);
        } else {
            console.warn(`Winner ${user} not found in user list.`);
        }
    }

    async setTheme(theme) {
        this.theme = theme;
        await drawbot.change_colour(SEMANTIC_COLOURS.ink.white);
        await drawbot.change_size(20);
        await drawbot.create_text(theme, this.x1 + (this.x2 - this.x1) * 0.44, this.y1 + 26);
    }

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    nominate(user, nomination) {
        // Don't accept nominations if not in nomination phase
        if (!this.voteManager || this.voteManager.started) {
            drawbot.send_pm(user, "Not currently accepting nominations");
            return false;
        }

        // Limit nomination length
        if (nomination.length > 50) {
            drawbot.send_pm(user, "Nomination too long (max 50 characters)");
            return false;
        }

        this.nominations[user] = nomination;
        console.log(`${user} nominated: ${nomination}`);
        return true;
    }
}

class VoteManager {
    constructor() {
        this.started = false;
        this.votes = {};
        this.voteCounts = {};
        this.options = {};
        this.winners = [];
        this.type = null;
        this.voteDuration = 30; // Default to 30 seconds (multiplied to ms in startVote)
    }
    reset() {
        this.started = false;
        this.votes = {};
        this.voteCounts = {};
        this.options = {};
        this.winners = [];
        this.type = null;
    }
    startVote(type, user, options = {}, duration = 30) {
        this.started = true;
        this.options = options; //used in the get winners
        this.votes = {};
        this.winners = [];
        this.voteDuration = duration * 1000; // Set the custom duration
        let message;
        drawbot.send_chat("----------------------------------");
        this.type = type;
        switch (type) {
            case "theme":
                message = "Vote for the next theme!";
                break;
            case "drawgame":
                message = "Vote for your favourite art!";
                break;
            case "kick":
                message = `Vote to kick user ${user}? [y/n]`;
                options = ['y', 'n'];
                break;
        }

        console.log(`${message} (${options}) `);

        drawbot.send_chat(`${message} (${duration}s remaining):`);

        if (this.type == "drawgame") {
            drawbot.send_chat("Use !vote <user> in PM or public chat");
        } else if (this.type == "kick") {
            drawbot.send_chat("Use !vote y or !vote n in PM or public chat");
            drawbot.send_chat(`(${options[0]}) or (${options[1]})`);
        } else {
            let o_keys = Object.keys(options);
            let o_values = Object.values(options);
            drawbot.send_chat("Use !vote A/B/C/etc in PM or public chat");
            for (let i = 0; i < o_keys.length; i += 2) {
                if (o_keys[i + 1]) {
                    drawbot.send_chat(`(${o_keys[i]}): ${o_values[i]}, (${o_keys[i+1]}): ${o_values[i+1]} `);
                } else {
                    drawbot.send_chat(`(${o_keys[i]}): ${o_values[i]}`);
                }
            }
        }

        setTimeout(() => {
            drawbot.send_chat(`${this.voteDuration / 2000} seconds remaining...`); // Display half time
        }, this.voteDuration / 2);

        setTimeout(() => {
            this.getWinners();
        }, this.voteDuration);
    }

    addVote(vote, user, chattype) {
        if (!this.started) {
            drawbot.send_pm(user, "No ongoing vote.");
            return;
        }

        console.log("chat type: ", chattype);

        // Send confirmation (only PM for private votes, always for drawgame)
        const shouldConfirm = chattype === "user" || this.type === "drawgame";
        if (shouldConfirm) {
            drawbot.send_pm(user, `Vote ${vote} added`);
        }

        // Prevent self-voting in drawgame (case-insensitive)
        if (this.type === "drawgame" && vote.toLowerCase() === user.toLowerCase()) {
            console.log("Not adding vote: can't vote for self!");
            drawbot.send_pm(user, "You can't vote for yourself, nerd!");
            drawbot.send_chat(`${user} attempted to vote for themself!`);
            return;
        }

        // Process vote based on type
        let processedVote;
        if (this.type === "drawgame") {
            // Case-insensitive match for usernames
            const matchedUsername = this.options.find(
                username => username.toLowerCase() === vote.toLowerCase()
            );
            if (!matchedUsername) {
                drawbot.send_pm(user, "Invalid vote: user not found");
                return;
            }
            processedVote = matchedUsername;
        } else {
            // For theme/kick votes, convert to lowercase
            processedVote = vote.toLowerCase();

            // Validate vote option exists
            const validOptions = Array.isArray(this.options) ?
                this.options :
                Object.keys(this.options);

            if (!validOptions.map(o => o.toLowerCase()).includes(processedVote)) {
                drawbot.send_pm(user, `Invalid vote. Choose from: ${validOptions.join(", ")}`);
                return;
            }
        }

        console.log("Adding vote: ", processedVote, " from: ", user);
        this.votes[user] = processedVote;
    }


    getWinners() {
        this.started = false;
        const voteCounts = {};
        let voteOptions;

        // Determine vote options based on the type of this.options
        if (Array.isArray(this.options)) {
            voteOptions = this.options;
        } else {
            voteOptions = Object.values(this.options);
        }

        // Handle case when no votes are cast
        if (Object.keys(this.votes).length === 0) {
            if (this.type === "kick") {
                console.log("Nobody voted");
                this.winners = [];
            } else {
                console.log("Nobody voted: Picking random winner");
                drawbot.send_chat("Nobody voted! Picking a random winner");
                const randomIndex = Math.floor(Math.random() * voteOptions.length);
                const randomWinner = voteOptions[randomIndex];
                this.winners = [randomWinner];
                console.log(`The winner is: ${randomWinner}`);
            }
            return;
        }

        // Count the votes for each option
        for (const vote of Object.values(this.votes)) {
            voteCounts[vote] = (voteCounts[vote] || 0) + 1;
        }

        let maxVotes = 0;
        let winners = [];

        // Determine the options with the highest vote count
        for (const [option, count] of Object.entries(voteCounts)) {
            if (count > maxVotes) {
                maxVotes = count;
                winners = [option];
            } else if (count === maxVotes) {
                winners.push(option);
            }
        }

        // Convert winning options to their corresponding values if necessary
        if (!Array.isArray(this.options)) {
            winners = winners.map(winner => this.options[winner]);
        }

        this.winners = winners;

        const winnerText = winners.length > 1 ? winners.join(", ") : winners[0];
        console.log(`Winner(s): ${winnerText}`);
        this.voteCounts = voteCounts;
    }
}




function buildCustomCss(palette) {
    const d = derivePalette(palette);
    const S = SEMANTIC_COLOURS;
    const rgb = h => hexToRgb(h).join(", ");
    return `:root, [data-bs-theme=D] {
    --bs-btn-bg: ${d.btnBg};
    --bs-blue: ${S.blue};
    --bs-indigo: ${S.indigo};
    --bs-purple: ${S.purple};
    --bs-pink: ${S.pink};
    --bs-red: ${S.danger};
    --bs-orange: ${d.p};
    --bs-yellow: ${S.warning};
    --bs-green: ${S.success};
    --bs-teal: ${S.teal};
    --bs-cyan: ${S.info};
    --bs-black: ${S.black};
    --bs-white: ${S.white};
    --bs-gray: ${d.muted};
    --bs-gray-dark: ${d.s6};
    --bs-gray-100: ${d.sd1};
    --bs-gray-200: ${d.s6};
    --bs-gray-300: ${d.sd2};
    --bs-gray-400: ${d.sd4};
    --bs-gray-500: ${d.g5}ff;
    --bs-gray-600: ${d.g6}ff;
    --bs-gray-700: ${d.gy};
    --bs-gray-800: ${d.s};
    --bs-gray-900: ${d.s6};
    --bs-primary: ${d.p};
    --bs-secondary: ${d.gy};
    --bs-success: ${S.success};
    --bs-info: ${S.info};
    --bs-warning: ${S.warning};
    --bs-danger: ${S.danger};
    --bs-light: ${d.s};
    --bs-dark: ${d.bg};
    --bs-primary-rgb: ${d.pRgb};
    --bs-secondary-rgb: ${d.gyRgb};
    --bs-success-rgb: ${rgb(S.success)};
    --bs-info-rgb: ${rgb(S.info)};
    --bs-warning-rgb: ${rgb(S.warning)};
    --bs-danger-rgb: ${rgb(S.danger)};
    --bs-light-rgb: ${d.sRgb};
    --bs-dark-rgb: ${d.bgRgb};
    --bs-primary-text-emphasis: ${d.pHi};
    --bs-secondary-text-emphasis: ${d.muted};
    --bs-success-text-emphasis: ${d.successText};
    --bs-info-text-emphasis: ${d.infoText};
    --bs-warning-text-emphasis: ${d.warningText};
    --bs-danger-text-emphasis: ${d.dangerText};
    --bs-light-text-emphasis: ${d.muted};
    --bs-dark-text-emphasis: ${d.muted};
    --bs-primary-bg-subtle: ${d.sd3};
    --bs-primary-bg: ${d.sAlt}ff; 
    --bs-secondary-bg-subtle: ${d.sbs};
    --bs-success-bg-subtle: ${d.successBg};
    --bs-info-bg-subtle: ${d.infoBg};
    --bs-warning-bg-subtle: ${d.warningBg};
    --bs-danger-bg-subtle: ${d.dangerBg};
    --bs-light-bg-subtle: ${d.lbs};
    --bs-dark-bg-subtle: ${d.dbs};
    --bs-primary-border-subtle: ${d.pLo};
    --bs-secondary-border-subtle: ${d.secBorder};
    --bs-success-border-subtle: ${d.successBorder};
    --bs-info-border-subtle: ${d.infoBorder};
    --bs-warning-border-subtle: ${d.warningBorder};
    --bs-danger-border-subtle: ${d.dangerBorder};
    --bs-light-border-subtle: ${d.s};
    --bs-dark-border-subtle: ${d.bg};
    --bs-white-rgb: ${rgb(S.white)};
    --bs-black-rgb: ${rgb(S.black)};
    --bs-font-sans-serif: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", "Liberation Sans", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
    --bs-font-monospace: SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
    --bs-gradient: linear-gradient(180deg, rgba(${d.pRgb}, 0.15), rgba(${d.pRgb}, 0));
    --bs-body-font-family: var(--bs-font-sans-serif);
    --bs-body-font-size: 0.8rem;
    --bs-body-font-weight: 200;
    --bs-body-line-height: 1.5;
    --bs-body-color: ${d.t};
    --bs-body-color-rgb: ${d.tRgb};
    --bs-body-bg: ${d.bg};
    --bs-body-bg-rgb: ${d.bgRgb};
    --bs-emphasis-color: ${d.emph};
    --bs-emphasis-color-rgb: ${d.emphRgb};
    --bs-secondary-color: rgba(${d.tRgb}, 0.75);
    --bs-secondary-color-rgb: ${d.tRgb};
    --bs-secondary-bg: ${d.s6};
    --bs-secondary-bg-rgb: ${d.s6Rgb};
    --bs-tertiary-color: rgba(${d.tRgb}, 0.5);
    --bs-tertiary-color-rgb: ${d.tRgb};
    --bs-tertiary-bg: ${d.sd3}ff;
    --bs-heading-color: ${d.p};
    --bs-link-color: ${d.p};
    --bs-link-color-rgb: ${d.pRgb};
    --bs-link-decoration: underline;
    --bs-link-hover-color: ${d.pHi};
    --bs-link-hover-color-rgb: ${d.pHiRgb};
    --bs-code-color: ${d.code};
    --bs-highlight-color: ${d.t};
    --bs-highlight-bg: ${d.hl};
    --bs-border-width: 1px;
    --bs-border-style: solid;
    --bs-border-color: ${d.sd5}ff;
    --bs-border-color-translucent: rgba(${d.pRgb}, 0.175);
    --bs-border-radius: 0.375rem;
    --bs-border-radius-sm: 0.25rem;
    --bs-border-radius-lg: 0.5rem;
    --bs-border-radius-xl: 1rem;
    --bs-border-radius-xxl: 2rem;
    --bs-border-radius-2xl: var(--bs-border-radius-xxl);
    --bs-border-radius-pill: 50rem;
    --bs-box-shadow: 0 0.5rem 1rem rgba(${rgb(S.black)}, 0.5);
    --bs-box-shadow-sm: 0 0.125rem 0.25rem rgba(${rgb(S.black)}, 0.3);
    --bs-box-shadow-lg: 0 1rem 3rem rgba(${rgb(S.black)}, 0.6);
    --bs-box-shadow-inset: inset 0 1px 2px rgba(${rgb(S.black)}, 0.3);
    --bs-focus-ring-width: 0.25rem;
    --bs-focus-ring-opacity: 0.25;
    --bs-focus-ring-color: rgba(${d.pRgb}, 0.25);
    --bs-form-valid-color: ${S.success};
    --bs-form-valid-border-color: ${S.success};
    --bs-form-invalid-color: ${S.danger};
    --bs-form-invalid-border-color: ${S.danger};
}


.blockwelcome{
    filter: contrast(1.2);
}

@keyframes moveBG {
    0% {
        background-position: 0 0
    }

    100% {
        background-position: 0 -450px
    }
}



.mod-crown.userlistIcon{
    padding-left: 10px;
    font-size: 0.88rem;
}
.myself>.text-center{
    color: var(--bs-primary);
}
tbody#userlist > tr{
    display: block;
    margin-bottom: -1px;
    white-space: nowrap;
    overflow: hidden;
    cursor: pointer;
}   
tbody#userlist > tr.myself{
    margin-bottom: -2px;
    padding-top: 2px;
}

.messengerUser{
    border-bottom: 1px solid var(--bs-tertiary-bg);
}
.messengerUser.selected{
    background-color: var(--bs-tertiary-bg) !important;
}


.badge.badge-secondary{
    background-color: var(--bs-primary);
}
/* Zexium mod menu ("mods" dialog) on the D palette */
.dialog[name="mods"] .main-content{
    background-color: ${d.s6} !important;
    color: ${d.t} !important;
}
.dialog[name="mods"] #undoContainer,
.dialog[name="mods"] #tweaksContainer,
.dialog[name="mods"] #messengerContainer,
.dialog[name="mods"] #ipStatsContainer{
    background-color: ${d.sd2} !important;
    color: ${d.t} !important;
}
.dialog[name="mods"] .sidebar,
.dialog[name="mods"] .tab-buttons,
.dialog[name="mods"] #ipStatsButtons,
.dialog[name="mods"] .trackers-settings .tracker-toggle{
    background-color: ${d.sd3} !important;
    border-color: ${d.sd5} !important;
}
.dialog[name="mods"] .subcontentOption,
.dialog[name="mods"] .action-button,
.dialog[name="mods"] #ipStatsButtons button,
.dialog[name="mods"] #tweaksButtons button{
    background-color: ${d.s} !important;
    color: ${d.t} !important;
    border-color: ${d.sd5} !important;
}
.dialog[name="mods"] .subcontentOption:hover,
.dialog[name="mods"] .action-button:hover,
.dialog[name="mods"] #ipStatsButtons button:hover,
.dialog[name="mods"] #tweaksButtons button:hover,
.dialog[name="mods"] .subcontentOption.active,
.dialog[name="mods"] .subcontentOption.selected{
    background-color: var(--bs-primary) !important;
    color: ${d.onP} !important;
}
.dialog[name="mods"] .tab-button{
    color: ${d.muted} !important;
}
.dialog[name="mods"] .tab-button:hover:not(.active){
    background-color: ${d.s} !important;
    color: ${d.t} !important;
}
.dialog[name="mods"] .tab-button.active{
    color: var(--bs-primary) !important;
    border-color: var(--bs-primary) !important;
}
.dialog[name="mods"] .styled-input,
.dialog[name="mods"] .styled-dropdown,
.dialog[name="mods"] input[type="text"],
.dialog[name="mods"] input[type="number"],
.dialog[name="mods"] select{
    background-color: ${d.sd4} !important;
    color: ${d.t} !important;
    border: 1px solid ${d.sd5} !important;
}
.dialog[name="mods"] .styled-checkbox{
    background-color: ${d.sd4} !important;
    border-color: ${d.sd5} !important;
}
.dialog[name="mods"] .styled-checkbox:checked{
    background-color: var(--bs-primary) !important;
    border-color: var(--bs-primary) !important;
}
.dialog[name="mods"] .styled-checkbox{
    width: 18px !important;
    height: 18px !important;
    flex: 0 0 18px;
    border-width: 1px !important;
    transition: background-color 0.15s ease;
}
/* a drawn white tick instead of the green check glyph */
.dialog[name="mods"] .styled-checkbox:checked::after{
    content: "" !important;
    width: 5px;
    height: 10px;
    border: solid ${d.onP};
    border-width: 0 2px 2px 0;
    background: none !important;
    font-size: 0 !important;
    transform: translate(-50%, -60%) rotate(45deg) !important;
}

/* narrower sidebar */
.dialog[name="mods"] .sidebar{
    width: 115px !important;
    flex: 0 0 115px;
    padding: 8px 6px !important;
}
.dialog[name="mods"] .subcontentOption{
    font-size: 12px !important;
    padding: 8px 6px !important;
}

/* tweaks: plain checkbox options two per row; sliders, dropdowns and button rows stay full width */
.dialog[name="mods"] #tweaksContainer{
    padding: 8px 12px 8px 12px !important;
    display: grid !important;
    grid-template-columns: 1fr 1fr;
    column-gap: 14px;
    align-content: start;
}
.dialog[name="mods"] #tweaksContainer > *{
    grid-column: 1 / -1;
}
.dialog[name="mods"] #tweaksContainer > .form-group:has(.styled-checkbox):not(:has(select, button, input:not([type="checkbox"]))){
    grid-column: auto;
    margin-bottom: 8px !important;
}
.dialog[name="mods"] #tweaksContainer > .form-group label{
    font-size: 12px;
    line-height: 1.25;
}
.dialog[name="mods"] input[type="checkbox"]{
    accent-color: var(--bs-primary);
}
.dialog[name="mods"] label,
.dialog[name="mods"] .trackers-settings .tracker-toggle-label{
    color: ${d.t} !important;
}
.dialog[name="mods"] p,
.dialog[name="mods"] .trackers-settings .tracker-description{
    color: ${d.muted} !important;
}
.dialog[name="mods"] h2,
.dialog[name="mods"] h3,
.dialog[name="mods"] .trackers-settings .tracker-title i{
    color: var(--bs-primary) !important;
}
.dialog[name="mods"] .section-header{
    border-color: ${d.sd5} !important;
}
.dialog[name="mods"] .trackers-settings .tracker-section{
    background-color: ${d.sd3} !important;
}
.dialog[name="mods"] .trackers-settings .slider{
    background-color: ${d.s} !important;
}
.dialog[name="mods"] .trackers-settings input:checked + .slider,
.dialog[name="mods"] .trackers-settings .reload-button{
    background-color: var(--bs-primary) !important;
}
.dialog[name="mods"] ::-webkit-scrollbar-track{
    background: ${d.sd2} !important;
}
.dialog[name="mods"] ::-webkit-scrollbar-thumb{
    background: ${d.s} !important;
}
.dialog[name="mods"] ::-webkit-scrollbar-thumb:hover{
    background: var(--bs-primary) !important;
}

/* gallery tag buttons (13.5.7); colours from FlockMod's dark theme */
.badge-gallerytag{
    background-color: ${d.gtBg};
    color: ${d.gtFg};
}
.badge-galleryuser{
    background-color: ${d.guBg};
    color: ${d.guFg};
}
.badge-galleryspecial{
    background-color: ${d.gsBg};
    color: ${d.gsFg};
}
.navbar-brand{
    color:var(--bs-primary) !important;
}
.navbar-version{
    color: ${S.alertRed} !important;
}
/* colour only: the 13.4.0-era absolute positioning made the 13.5.7 splash title jump onto
   the loading text the moment this theme loaded */
.splashScreenText {
    color: var(--bs-primary) !important;
    white-space: nowrap;
    transition: color 0.8s;
}

.fas.cursorCenter{
    color: var(--bs-primary) !important;
} 
tr.someoneelse > td {
        font-weight: 300 !important;
        font-size: 0.74rem !important;
    }
tr.myself > td {
    font-size: 0.74rem !important;
    font-weight: 350 !important;
}

.notifyMSG_room>span.rankUU,
tr > td.rankUU,
.chatBlock > .msgUsername.rankUU{
    color: ${d.rank.UU} !important;
}
.notifyMSG_room>span.rankRU,
tr > td.rankRU,
.chatBlock > .msgUsername.rankRU{
    color: ${d.emph} !important;
}
.notifyMSG_room>span.rankTU,
tr > td.rankTU,
.chatBlock > .msgUsername.rankTU{
    color: ${d.rank.TU} !important;
}

.notifyMSG_room>span.rankRM,
tr > td.rankRM,
.chatBlock > .msgUsername.rankRM{
    color: ${d.rank.RM} !important;
}
.notifyMSG_room>span.rankFM,
tr > td.rankFM,
.chatBlock > .msgUsername.rankFM{
    color: ${d.rank.FM} !important;
}

.notifyMSG_room>span.rankLM,
tr > td.rankLM,
.chatBlock > .msgUsername.rankLM{
    color: ${d.rank.LM} !important;
}
.notifyMSG_room>span.rankRO,
tr > td.rankRO,
.chatBlock > .msgUsername.rankRO{
    color: ${d.rank.RO} !important;
}
.notifyMSG_room>span.rankGM,
tr > td.rankGM,
.chatBlock > .msgUsername.rankGM{
    color: ${d.rank.GM} !important;
}


.channelTypeUser:not(.selected) {
    border-color: ${d.chanUser};
}
.channelTypeUser.selected {
    border-color: var(--bs-primary);
}

.regularRow.selected{
    background-color: var(--bs-tertiary-bg) !important;
}
.btn#sidebarCollapse{
    border-radius: 0;
}
.btn[name='newPM']{
    background-color: var(--bs-gray-300);
}
.btn[name='newPM']:hover{
    background-color: var(--bs-gray-700);
}
.roomDescription{
    background-color: var(--bs-tertiary-bg);
}
div[data-type='room']{
  background-color: var(--bs-tertiary-bg);
}
div[data-type='room'].selected{
    background-color: ${d.sl};
}
div[data-type='user']{
  background-color: var(--bs-tertiary-bg);
}
div[data-type='user'].selected{
    background-color: ${d.sl};
}


#sidebar{
    background-color: var(--bs-tertiary-bg);
}
/* Body and Base Styles */
body {
    /* Main content area background */
    background-color: var(--bs-gray-900); 
    color: var(--bs-body-color);
}

a, a:active, a:focus, a:link {
    color: var(--bs-link-color);
}

a:hover {
    color: var(--bs-link-hover-color);
}

h1, h2, h3, h4, h5, h6 {
    color: var(--bs-heading-color);
    padding-bottom: 4px;
}

.table {
    color: var(--bs-body-color);
}

/* Header and Navigation */
.headerBox {

    background-color: var(--bs-gray-800);
    color: var(--bs-body-color);
}

.navbar-light .navbar-brand {
    color: var(--bs-body-color);
}

.navbar-light .navbar-brand:focus, .navbar-light .navbar-brand:hover {
    color: var(--bs-body-color);
}

.topNavbar {
    border-bottom: 2px solid var(--bs-border-color);
    color: ${d.emph};
}

.topNavbar > .container {
    background-color: var(--bs-secondary-bg);
}

.bottomNavbar {
    background-color: var(--bs-secondary-bg);
    border-top: 2px solid var(--bs-border-color);
    color: var(--bs-body-color);
}

.sidebarNavbar {
    background-color: var(--bs-secondary-bg);
    border-top: 1px solid var(--bs-border-color);
    color: var(--bs-body-color);
}

.topNavbar .navbar-nav .nav-link {
    color: var(--bs-body-color);
}

.bottomNavbar .navbar-nav .nav-link {
    color: var(--bs-body-color);
}

.sidebarNavbar .navbar-nav .nav-link:not(.disabled) {
    color: var(--bs-body-color);
}

.sidebarNavbar .navbar-nav .nav-link.disabled {
    color: var(--bs-gray-600);
}

.topNavbar .navbar-nav .nav-link:hover {
    color: var(--bs-emphasis-color);
    background-color: var(--bs-gray-700);
}

.sidebarNavbar .navbar-nav .nav-link:hover {
    color: var(--bs-link-hover-color);
    background-color: var(--bs-tertiary-bg);
}

.bottomNavbar .navbar-nav .nav-link:hover {
    color: var(--bs-link-hover-color);
    background-color: var(--bs-tertiary-bg);
}

.bottomNavbar .selected {
    background-color: var(--bs-gray);
}

.topNavbar .dropdown-menu {
    border: 1px solid var(--bs-border-color) !important;
    background-color: var(--bs-tertiary-bg) !important;
}

.topNavbar .dropdown-item {
    background-color: var(--bs-tertiary-bg) !important;
}

.topNavbar .dropdown-item:hover {
    background-color: var(--bs-gray-700) !important;
}

#topbarProgress .bar {
    background-color: var(--bs-primary);
}

.nav-separator {
    background-color: var(--bs-border-color);
}

/* Dialog Styles */
.dialogTitlebar {
    background-color: var(--bs-gray-700);
}

.dialogTitlebar.inactive {
    background-color: var(--bs-gray-800);
}

.dialog {
    /* Dialog box background */
    color: var(--bs-body-color);
    background-color: var(--bs-secondary-bg);
    border-color: var(--bs-border-color);
}

.dialogTitle {
    color: var(--bs-body-color);
}

.dialogTitle a {
    color: var(--bs-body-color);
}

.leftSide {
    background: var(--bs-tertiary-bg);
}

.dynamicDialogArea {
    background-color: var(--bs-tertiary-bg);
    color: var(--bs-body-color);
}

/* FIX: Input fields (less dark) */
.dialog .form-control {
    /* Changed from --bs-dark to the slightly less intense --bs-gray-900 */
    background-color: var(--bs-gray-400); 
    border: 1px solid var(--bs-border-color);
    color: var(--bs-body-color);
}

.dialog .form-control:focus {
    /* Changed from --bs-dark to the slightly less intense --bs-gray-900 */
    background-color: var(--bs-gray-400); 
    border: 1px solid var(--bs-primary);
    color: var(--bs-body-color);
}

.dialog > .form-control:disabled, .form-control[readonly] {
    background-color: var(--bs-gray-900);
    border: 1px solid var(--bs-border-color);
    color: var(--bs-gray);
}

/* Buttons */
.btn-danger:not(:disabled):not(.disabled),
.btn-danger:not(:disabled):not(.disabled):focus,
.btn-default:not(:disabled):not(.disabled),
.btn-default:not(:disabled):not(.disabled):focus,
.btn-info:not(:disabled):not(.disabled),
.btn-info:not(:disabled):not(.disabled):focus,
.btn-primary:not(:disabled):not(.disabled),
.btn-primary:not(:disabled):not(.disabled):focus,
.btn-success:not(:disabled):not(.disabled),
.btn-success:not(:disabled):not(.disabled):focus,
.btn-warning:not(:disabled):not(.disabled),
.btn-warning:not(:disabled):not(.disabled):focus {
    background-color: var(--bs-primary);
    border: 1px solid var(--bs-primary);
    color: var(--bs-emphasis-color);
}


.input-group.chatTextGroup > .btn-danger:not(:disabled):not(.disabled),
.input-group.chatTextGroup > .btn-danger:not(:disabled):not(.disabled):focus,
.input-group.chatTextGroup > .btn-default:not(:disabled):not(.disabled),
.input-group.chatTextGroup > .btn-default:not(:disabled):not(.disabled):focus,
.input-group.chatTextGroup > .btn-info:not(:disabled):not(.disabled),
.input-group.chatTextGroup > .btn-info:not(:disabled):not(.disabled):focus,
.input-group.chatTextGroup > .btn-primary:not(:disabled):not(.disabled),
.input-group.chatTextGroup > .btn-primary:not(:disabled):not(.disabled):focus,
.input-group.chatTextGroup > .btn-success:not(:disabled):not(.disabled),
.input-group.chatTextGroup > .btn-success:not(:disabled):not(.disabled):focus,
.input-group.chatTextGroup > .btn-warning:not(:disabled):not(.disabled),
.input-group.chatTextGroup > .btn-warning:not(:disabled):not(.disabled):focus {
    background-color: var(--bs-gray-800); 
    border: 1px solid var(--bs-gray-800); 
    color: var(--bs-emphasis-color);
}


.input-group.chatTextGroup > .btn-danger:not(:disabled):not(.disabled):hover,
.input-group.chatTextGroup > .btn-danger:not(:disabled):not(.disabled):focus:hover,
.input-group.chatTextGroup > .btn-default:not(:disabled):not(.disabled):hover,
.input-group.chatTextGroup > .btn-default:not(:disabled):not(.disabled):focus:hover,
.input-group.chatTextGroup > .btn-info:not(:disabled):not(.disabled):hover,
.input-group.chatTextGroup > .btn-info:not(:disabled):not(.disabled):focus:hover,
.input-group.chatTextGroup > .btn-primary:not(:disabled):not(.disabled):hover,
.input-group.chatTextGroup > .btn-primary:not(:disabled):not(.disabled):focus:hover,
.input-group.chatTextGroup > .btn-success:not(:disabled):not(.disabled):hover,
.input-group.chatTextGroup > .btn-success:not(:disabled):not(.disabled):focus:hover,
.input-group.chatTextGroup > .btn-warning:not(:disabled):not(.disabled):hover,
.input-group.chatTextGroup > .btn-warning:not(:disabled):not(.disabled):focus:hover {
    background-color: var(--bs-gray-400);
    border: 1px solid var(--bs-gray-400);
    color: var(--bs-emphasis-color);
}

.btn-danger.disabled,
.btn-default.disabled,
.btn-info.disabled,
.btn-primary.disabled,
.btn-secondary.disabled,
.btn-success.disabled,
.btn-warning.disabled {
    background-color: var(--bs-gray-700);
    border: 1px solid var(--bs-gray-700);
    color: var(--bs-gray);
}

.btn-danger:not(:disabled):not(.disabled):hover,
.btn-default:not(:disabled):not(.disabled):hover,
.btn-info:not(:disabled):not(.disabled):hover,
.btn-primary:not(:disabled):not(.disabled):hover,
.btn-success:not(:disabled):not(.disabled):hover,
.btn-warning:not(:disabled):not(.disabled):hover {
    background-color: var(--bs-primary-text-emphasis);
    border: 1px solid var(--bs-primary-text-emphasis);
    color: var(--bs-emphasis-color);
}

.btn-secondary:not(:disabled):not(.disabled) {
    background-color: var(--bs-secondary);
    border: 1px solid var(--bs-secondary);
    color: var(--bs-emphasis-color);
}

.btn-secondary:not(:disabled):not(.disabled):hover {
    background-color: var(--bs-secondary-text-emphasis);
    border: 1px solid var(--bs-secondary-text-emphasis);
    color: var(--bs-emphasis-color);
}

.btn-transparent {
    color: var(--bs-body-color);
}

/* Sidebar */
#sidebar {
    background-color: var(--bs-tertiary-bg);
    color: var(--bs-body-color);
    border-left-color: var(--bs-border-color) !important;
}

.containerSidebar .containerFooter {
    background-color: var(--bs-tertiary-bg);
}

.boxBgContainer .containerContent {
    background-color: var(--bs-secondary-bg);
}

.toolbar {
    background-color: var(--bs-secondary-bg);
}

/* Active Tool Color */
.selectedTool {
    /* Use gray-800 to stand out from the secondary-bg toolbar background */
    background-color: var(--bs-gray-800); 
    border-radius: 0;
}

#DrawingArea {
    background-color: var(--bs-gray-100);
}

.containerSidebar .containerTitle {
    color: var(--bs-heading-color);
}

.sidebarCollapseIcon {
    color: var(--bs-body-color);
}

/* User List */
#userlistBox {
    background-color: transparent;
    color: var(--bs-body-color);
}

/* Alternating row colors in User List */
#userlistBox td {
    background-color: transparent;
}

/* FIX: Table Stripes - Using primary-bg (lighter) and secondary-bg (darker) for clear differentiation */
#userlistBox tr:nth-child(2n) {
    background-color: var(--bs-secondary-bg); /* Darker Stripe */
}

#userlistBox tr:nth-child(odd) {
    background-color: var(--bs-primary-bg); /* Lighter Stripe */
}

#userlistBox tr.selected {
    background-color: var(--bs-gray-700) !important;
}

#userlistBox tr:hover {
    background-color: var(--bs-gray-700) !important;
}

/* Layers */
.layerPreview {
    /* Changed from gray-800 to tertiary-bg to create contrast with the sidebar */
    background-color: var(--bs-tertiary-bg);
    border-left: 4px solid transparent;
}

.layerPreview img {
    border: 1px solid var(--bs-border-color); 
}

.layerPreview:hover {
    background-color: var(--bs-gray-700);
}

.selectedLayer {
    background-color: var(--bs-primary-bg-subtle);
    border-left: 4px solid var(--bs-primary);
}

.layerPreview a {
    color: var(--bs-body-color);
}

/* Custom Controls */
.fmNumericInput.readOnly input {
    color: var(--bs-gray);
}

/* Tool buttons and controls */
.fmNumericInput.readOnly button {
    background-color: var(--bs-gray-700);
    color: var(--bs-gray);
}

.fmNumericInput:not(.readOnly) button {
    background-color: var(--bs-gray-700);
    color: var(--bs-body-color);
}

.fmNumericInput:not(.readOnly) button:hover {
    background-color: var(--bs-gray-600);
}

.fmSelector .btn {
    background-color: var(--bs-gray-700);
    color: var(--bs-body-color);
}

.fmSelector .btn.selected {
    background-color: var(--bs-primary);
}

.fmSelector .btn:not(.selected):hover {
    background-color: var(--bs-gray-600);
}

.fmSlider {
    background-color: var(--bs-gray-700);
    border-radius: 5px;
}

.fmSlider:not(.readOnly) > .fmThumb {
    background-color: var(--bs-primary);
    color: var(--bs-emphasis-color);
}

.fmSlider.readOnly > .fmThumb {
    background-color: var(--bs-gray-700);
    color: var(--bs-gray);
}

.fmSlider > .fmThumb {
    border-radius: 5px;
}

.fmSlider.readOnly > .fmSelectedArea {
    background-color: var(--bs-gray-700);
}

.fmSlider:not(.readOnly) > .fmSelectedArea {
    background-color: var(--bs-primary-border-subtle);
}

.fmSlider:not(.readOnly) > .fmThumb:hover {
    color: var(--bs-emphasis-color);
    background-color: var(--bs-primary-text-emphasis);
}

.fmButton.readOnly > a {
    background-color: var(--bs-gray);
}

.fmButton:not(.readOnly) > a {
    background-color: var(--bs-gray-700);
}

.fmButton > a {
    border-color: var(--bs-border-color);
}

.fmButton > a:hover {
    background-color: var(--bs-gray-600);
}

/* Color and Preset Bubbles */
.presetBubble {
    background-color: var(--bs-tertiary-bg);
    color: ${d.bubbleFg} !important;
}

.colorBubble {
    border: 1px solid var(--bs-border-color);
    background-color: var(--bs-body-color);
}

.presetBubble:hover {
    border: 1px solid var(--bs-primary);
}

.colorBubble:hover {
    border: 1px solid var(--bs-primary);
}

/* Switch */
.fmSwitch {
    border-radius: 5px;
}

.fmSwitch:not(.readOnly) > .fmThumb {
    background-color: var(--bs-primary);
    color: var(--bs-emphasis-color);
}

.fmSwitch.readOnly > .fmThumb {
    background-color: var(--bs-gray-700);
}

.fmSwitch > .fmThumb {
    border: 0;
}

.fmSwitch:not(.readOnly) > .fmThumb:hover {
    background-color: var(--bs-primary-text-emphasis);
}

.fmSwitch .fmOn {
    background-color: var(--bs-primary-border-subtle);
}

.fmSwitch .fmOff {
    background-color: var(--bs-gray-800);
}

.fmSwitch:not(.readOnly) > .checkLabel {
    color: var(--bs-body-color);
}

.fmSwitch.readOnly > .checkLabel {
    color: var(--bs-gray);
}

/* Checkbox */
.fmCheckbox > .simpleBox {
    border-radius: 5px;
    border: 1px solid var(--bs-border-color);
}

.fmCheckbox:not(.readOnly) > .simpleBox {
    /* Changed to gray-700 for better contrast against tertiary-bg forms */
    background-color: var(--bs-gray-700);
}

.fmCheckbox.readOnly > .simpleBox {
    background-color: var(--bs-gray-900);
}

.fmCheckbox:not(.readOnly) > .fmOn {
    color: var(--bs-success);
}

.fmCheckbox:not(.readOnly) > .fmOff {
    color: var(--bs-danger);
}

/* Side Menu */
.sidemenu li a {
    color: var(--bs-body-color);
    border-bottom: 1px solid transparent;
}

.sidemenu li a:hover {
    background-color: var(--bs-gray-700);
}

.sidemenu li a.selected {
    background-color: var(--bs-primary-bg-subtle);
    color: var(--bs-primary);
}

/* Tables */
.fmTable {
    background-color: var(--bs-secondary-bg);
    color: var(--bs-body-color);
    border-collapse: collapse; 
    border: 1px solid var(--bs-border-color);
}

.fmTable td {
    background-color: transparent;
    color: var(--bs-body-color);
}

.fmTable td a {
    color: var(--bs-link-color);
}

.fmTable th {
    background-color: var(--bs-gray-900);
    color: var(--bs-emphasis-color);
    border: 1px solid var(--bs-border-color);
}

/* FIX: Table Stripes - Using primary-bg (lighter) and secondary-bg (darker) for clear differentiation */
.fmTable tr:nth-child(2n) {
    background-color: var(--bs-secondary-bg) !important; /* Darker Stripe */
}

.fmTable tr:nth-child(odd) {
    background-color: var(--bs-primary-bg) !important; /* Lighter Stripe */
}

.fmTable tr:hover {
    background-color: var(--bs-gray-700);
}

.fmTable tr.selected{
    background-color: var(--bs-tertiary-bg) !important;
}

.headerTable {
    background-color: var(--bs-tertiary-bg);
    color: var(--bs-body-color);
}


.tablePagination.selected {
    background-color: var(--bs-primary);
}

.tablePagination.selected:hover {
    background-color: var(--bs-primary-text-emphasis);
}

.tablePaginationNumber a:hover {
    background-color: var(--bs-gray-700);
}

.tablePagination {
    background-color: var(--bs-gray-700);
    color: var(--bs-body-color);
    margin-right: 2px;
}

.tablePagination:hover {
    color: var(--bs-body-color);
}

.tableContainer .dataBody {
    background-color: var(--bs-secondary-bg);
}

.tableBody {
    border: 1px solid var(--bs-border-color);
}

/* Alerts and Modals */
#alertContainer .alertMessage {
    background-color: var(--bs-secondary-bg);
    border: 3px solid var(--bs-border-color);
    border-radius: 4px;
}

#alertContainer .alertMessage .alertProgress {
    background-color: var(--bs-primary);
}

#confirmationContainer .confirmContent {
    background-color: var(--bs-secondary-bg);
    border: 3px solid var(--bs-border-color);
    border-radius: 4px;
}

.submodal .subcontent {
    background-color: var(--bs-gray-800);
    padding-top: 15px;
    opacity: 0.95;
}

/* Tooltips */
.customTooltip {
    background-color: var(--bs-gray-800);
    color: var(--bs-body-color);
}

/* Context Menu */
.context-menu-list {
    background: var(--bs-secondary-bg);
    border: 1px solid var(--bs-border-color);
}

.context-menu-item {
    background-color: var(--bs-secondary-bg) !important;
    color: var(--bs-body-color);
}

.context-menu-item:hover {
    background-color: var(--bs-gray-700) !important;
    color: var(--bs-body-color);
}

.context-menu-separator {
    border-bottom: 1px solid var(--bs-border-color);
}

/* Dropdown Menu */
.dropdown-menu {
    background: var(--bs-secondary-bg);
    border: 1px solid var(--bs-border-color);
}

.dropdown-item {
    background: var(--bs-secondary-bg);
    color: var(--bs-body-color);
}

.dropdown-item:hover {
    background: var(--bs-gray-700);
    color: var(--bs-body-color);
}

/* FlockMod 13.5.12 brush catalog, brush editor and tip gallery. Their
   colours come from FlockMod's theme file, which this theme replaces. */
.brushCatalogPanel {
    background-color: var(--bs-secondary-bg);
    border: 1px solid var(--bs-border-color);
    color: var(--bs-body-color);
}
.brushCatalogCategories {
    background-color: var(--bs-tertiary-bg);
}
.brushCatalogCategories a, .brushCatalogClose, .brushCatalogHead span {
    color: var(--bs-secondary-color);
}
.brushCatalogCategories a:hover {
    background-color: var(--bs-gray-700);
    color: var(--bs-body-color);
}
.brushCatalogCategories a.selected {
    background-color: var(--bs-secondary-bg);
    color: var(--bs-body-color);
}
.brushCatalogCategories a.selected::before {
    background-color: var(--bs-primary);
}
.brushCatalogFoot {
    border-top: 1px solid var(--bs-border-color);
}
.brushCatalogTile.selected, .brushCatalogTile:hover,
.tipGalleryTile:hover, .tipGalleryTile.selected, .brushEditorPaper.selected {
    background-color: var(--bs-gray-700);
}
.brushCatalogTile.selected, .brushEditorPaper.selected, .brushEditorTipImage, .tipGalleryTile.selected,
.brushPreviewRow.brushCatalogOpen .brushStrokePreview, .brushPreviewRow.clickable:hover .brushStrokePreview {
    box-shadow: 0 0 0 2px var(--bs-primary);
}
.brushCatalogTile.favorite .brushCatalogStar {
    color: var(--bs-warning);
}
.brushEditorChanged {
    background-color: var(--bs-primary);
}
.brushEditorPaperSample {
    box-shadow: 0 0 0 1px var(--bs-border-color);
}
.tipGalleryInfo {
    background-color: var(--bs-tertiary-bg);
}
.fmList > select {
    background-color: var(--bs-secondary-bg);
    border: 1px solid var(--bs-border-color);
    color: var(--bs-body-color);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 5'%3E%3Cpath d='M.5.5 4 4 7.5.5' fill='none' stroke='%23${d.t.replace("#", "")}' stroke-width='1.2'/%3E%3C/svg%3E");
}

/* Scrollbars */
.os-theme-light > .os-scrollbar > .os-scrollbar-track > .os-scrollbar-handle {
    background: rgba(${d.pRgb}, 1);
}

.os-theme-light > .os-scrollbar > .os-scrollbar-track > .os-scrollbar-handle:hover {
    background: rgba(${d.pRgb}, 1);
}

.os-theme-light > .os-scrollbar > .os-scrollbar-track > .os-scrollbar-handle:active {
    background: rgba(${d.pRgb}, 1);
}

::-webkit-scrollbar {
    background: var(--bs-body-bg);
}

::-webkit-scrollbar-thumb {
    background: rgba(${d.pRgb}, 1);
    -webkit-border-radius: 1ex;
    -webkit-box-shadow: 0 1px 2px rgba(${rgb(S.black)}, 0.75);
    cursor: grab;
}

::-webkit-scrollbar-corner {
    background: var(--bs-body-bg);
}

/* Miscellaneous */
kbd {
    background-color: var(--bs-gray-700);
    color: var(--bs-body-color);
}

fieldset {
    border-color: var(--bs-border-color);
}


.darkInput {
    /* Changed from --bs-dark to the slightly less intense --bs-gray-900 */
    background-color: var(--bs-gray-900);
    color: var(--bs-body-color);
    border-color: var(--bs-border-color);
}${d.extra}`;
}


let customSoundString = `data:audio/mpeg;base64,SUQzAwAAAABHS1RZRVIAAAAGAAAAMjAyNQBUREFUAAAABgAAADA0MDIAVElNRQAAAAYAAAAwOTEz
AFBSSVYAABuRAABYTVAAPD94cGFja2V0IGJlZ2luPSLvu78iIGlkPSJXNU0wTXBDZWhpSHpyZVN6
TlRjemtjOWQiPz4KPHg6eG1wbWV0YSB4bWxuczp4PSJhZG9iZTpuczptZXRhLyIgeDp4bXB0az0i
QWRvYmUgWE1QIENvcmUgNi4wLWMwMDIgNzkuMTY0MzYwLCAyMDIwLzAyLzEzLTAxOjA3OjIyICAg
ICAgICAiPgogPHJkZjpSREYgeG1sbnM6cmRmPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5LzAyLzIy
LXJkZi1zeW50YXgtbnMjIj4KICA8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0iIgogICAgeG1s
bnM6eG1wTU09Imh0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC9tbS8iCiAgICB4bWxuczpzdEV2
dD0iaHR0cDovL25zLmFkb2JlLmNvbS94YXAvMS4wL3NUeXBlL1Jlc291cmNlRXZlbnQjIgogICAg
eG1sbnM6c3RSZWY9Imh0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC9zVHlwZS9SZXNvdXJjZVJl
ZiMiCiAgICB4bWxuczp4bXA9Imh0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8iCiAgICB4bWxu
czp4bXBETT0iaHR0cDovL25zLmFkb2JlLmNvbS94bXAvMS4wL0R5bmFtaWNNZWRpYS8iCiAgICB4
bWxuczp0aWZmPSJodHRwOi8vbnMuYWRvYmUuY29tL3RpZmYvMS4wLyIKICAgIHhtbG5zOmNyZWF0
b3JBdG9tPSJodHRwOi8vbnMuYWRvYmUuY29tL2NyZWF0b3JBdG9tLzEuMC8iCiAgICB4bWxuczpk
Yz0iaHR0cDovL3B1cmwub3JnL2RjL2VsZW1lbnRzLzEuMS8iCiAgIHhtcE1NOkluc3RhbmNlSUQ9
InhtcC5paWQ6NGM4YWQ1YzQtYTk1ZC04NTQ1LTgxYzItNTJjNGQ2ZTI3YmZiIgogICB4bXBNTTpE
b2N1bWVudElEPSI0YTNkZTg1Yi1mODEwLThkNTMtM2IyYy00ZGMyMDAwMDAwNTUiCiAgIHhtcE1N
Ok9yaWdpbmFsRG9jdW1lbnRJRD0ieG1wLmRpZDo5NmZjYmQ2MC0zMDc4LWM5NDgtODIyNi1hMzZk
NzAzNjBiY2QiCiAgIHhtcDpNZXRhZGF0YURhdGU9IjIwMjUtMDItMDRUMDk6MTQ6MDMtMDU6MDAi
CiAgIHhtcDpNb2RpZnlEYXRlPSIyMDI1LTAyLTA0VDA5OjE0OjAzLTA1OjAwIgogICB4bXA6Q3Jl
YXRvclRvb2w9IkFkb2JlIFByZW1pZXJlIFBybyAyMDIwLjAgKFdpbmRvd3MpIgogICB4bXA6Q3Jl
YXRlRGF0ZT0iMjAyNS0wMi0wNFQwOToxMzozMi0wNTowMCIKICAgeG1wRE06YXVkaW9TYW1wbGVS
YXRlPSItMSIKICAgeG1wRE06YXVkaW9TYW1wbGVUeXBlPSIxNkludCIKICAgeG1wRE06YXVkaW9D
aGFubmVsVHlwZT0iU3RlcmVvIgogICB4bXBETTpzdGFydFRpbWVTY2FsZT0iMzAwMDAiCiAgIHht
cERNOnN0YXJ0VGltZVNhbXBsZVNpemU9IjEwMDEiCiAgIGRjOmZvcm1hdD0iTVAzIj4KICAgPHht
cE1NOkhpc3Rvcnk+CiAgICA8cmRmOlNlcT4KICAgICA8cmRmOmxpCiAgICAgIHN0RXZ0OmFjdGlv
bj0ic2F2ZWQiCiAgICAgIHN0RXZ0Omluc3RhbmNlSUQ9IjZiMDBiZTVhLTkxM2MtNWE1NC01ZWMw
LTFkMWQwMDAwMDA4MiIKICAgICAgc3RFdnQ6d2hlbj0iMjAyNS0wMi0wNFQwOToxNDowMy0wNTow
MCIKICAgICAgc3RFdnQ6c29mdHdhcmVBZ2VudD0iQWRvYmUgUHJlbWllcmUgUHJvIDIwMjAuMCAo
V2luZG93cykiCiAgICAgIHN0RXZ0OmNoYW5nZWQ9Ii8iLz4KICAgICA8cmRmOmxpCiAgICAgIHN0
RXZ0OmFjdGlvbj0iY3JlYXRlZCIKICAgICAgc3RFdnQ6aW5zdGFuY2VJRD0ieG1wLmlpZDphNGVm
MDc3Ny0wZDZhLWYzNDEtOGMwOS1jNTEyODYwY2NmMTkiCiAgICAgIHN0RXZ0OndoZW49IjIwMjUt
MDItMDRUMDk6MTQ6MDItMDU6MDAiCiAgICAgIHN0RXZ0OnNvZnR3YXJlQWdlbnQ9IkFkb2JlIFBy
ZW1pZXJlIFBybyAyMDIwLjAgKFdpbmRvd3MpIi8+CiAgICAgPHJkZjpsaQogICAgICBzdEV2dDph
Y3Rpb249InNhdmVkIgogICAgICBzdEV2dDppbnN0YW5jZUlEPSJ4bXAuaWlkOjYwMDRhNGFiLTM0
ZTktODE0Ni05M2UyLWYyNjkxNDljMTRhYyIKICAgICAgc3RFdnQ6d2hlbj0iMjAyNS0wMi0wNFQw
OToxNDowMy0wNTowMCIKICAgICAgc3RFdnQ6c29mdHdhcmVBZ2VudD0iQWRvYmUgUHJlbWllcmUg
UHJvIDIwMjAuMCAoV2luZG93cykiCiAgICAgIHN0RXZ0OmNoYW5nZWQ9Ii8iLz4KICAgICA8cmRm
OmxpCiAgICAgIHN0RXZ0OmFjdGlvbj0ic2F2ZWQiCiAgICAgIHN0RXZ0Omluc3RhbmNlSUQ9Inht
cC5paWQ6NGM4YWQ1YzQtYTk1ZC04NTQ1LTgxYzItNTJjNGQ2ZTI3YmZiIgogICAgICBzdEV2dDp3
aGVuPSIyMDI1LTAyLTA0VDA5OjE0OjAzLTA1OjAwIgogICAgICBzdEV2dDpzb2Z0d2FyZUFnZW50
PSJBZG9iZSBQcmVtaWVyZSBQcm8gMjAyMC4wIChXaW5kb3dzKSIKICAgICAgc3RFdnQ6Y2hhbmdl
ZD0iL21ldGFkYXRhIi8+CiAgICA8L3JkZjpTZXE+CiAgIDwveG1wTU06SGlzdG9yeT4KICAgPHht
cE1NOkluZ3JlZGllbnRzPgogICAgPHJkZjpCYWc+CiAgICAgPHJkZjpsaQogICAgICBzdFJlZjpp
bnN0YW5jZUlEPSJkOWEzODg5Yy0yNDdkLTM1ODEtODJjMy0zMjJkMDAwMDAwOTQiCiAgICAgIHN0
UmVmOmRvY3VtZW50SUQ9ImFlNDk1YmFkLTQ2NDEtNjg0Mi1iM2VmLTJlMmYwMDAwMDA2NyIKICAg
ICAgc3RSZWY6ZnJvbVBhcnQ9InRpbWU6Mjc4MTQ0NzM4NTI0OGYyNTQwMTYwMDAwMDBkMzAwNTgy
NTk0MTQ0ZjI1NDAxNjAwMDAwMCIKICAgICAgc3RSZWY6dG9QYXJ0PSJ0aW1lOjBkMzAwNTgyNTk0
MTQ0ZjI1NDAxNjAwMDAwMCIKICAgICAgc3RSZWY6ZmlsZVBhdGg9InVua25vd25fMjAyNS4wMi4w
NC0wOS4wOF8xLm1wNCIKICAgICAgc3RSZWY6bWFza01hcmtlcnM9Ik5vbmUiLz4KICAgICA8cmRm
OmxpCiAgICAgIHN0UmVmOmluc3RhbmNlSUQ9ImQ5YTM4ODljLTI0N2QtMzU4MS04MmMzLTMyMmQw
MDAwMDA5NCIKICAgICAgc3RSZWY6ZG9jdW1lbnRJRD0iYWU0OTViYWQtNDY0MS02ODQyLWIzZWYt
MmUyZjAwMDAwMDY3IgogICAgICBzdFJlZjpmcm9tUGFydD0idGltZToyNzgxNDQ3Mzg1MjQ4ZjI1
NDAxNjAwMDAwMGQzMDA1ODI1OTQxNDRmMjU0MDE2MDAwMDAwIgogICAgICBzdFJlZjp0b1BhcnQ9
InRpbWU6MGQzMDA1ODI1OTQxNDRmMjU0MDE2MDAwMDAwIgogICAgICBzdFJlZjpmaWxlUGF0aD0i
dW5rbm93bl8yMDI1LjAyLjA0LTA5LjA4XzEubXA0IgogICAgICBzdFJlZjptYXNrTWFya2Vycz0i
Tm9uZSIvPgogICAgPC9yZGY6QmFnPgogICA8L3htcE1NOkluZ3JlZGllbnRzPgogICA8eG1wTU06
UGFudHJ5PgogICAgPHJkZjpCYWc+CiAgICAgPHJkZjpsaT4KICAgICAgPHJkZjpEZXNjcmlwdGlv
bgogICAgICAgeG1wOkNyZWF0ZURhdGU9IjE5MDQtMDEtMDFUMDA6MDBaIgogICAgICAgeG1wOk1v
ZGlmeURhdGU9IjIwMjUtMDItMDRUMDk6MTE6MjgtMDU6MDAiCiAgICAgICB4bXA6TWV0YWRhdGFE
YXRlPSIyMDI1LTAyLTA0VDA5OjExOjI4LTA1OjAwIgogICAgICAgdGlmZjpPcmllbnRhdGlvbj0i
MSIKICAgICAgIHhtcE1NOkluc3RhbmNlSUQ9ImQ5YTM4ODljLTI0N2QtMzU4MS04MmMzLTMyMmQw
MDAwMDA5NCIKICAgICAgIHhtcE1NOkRvY3VtZW50SUQ9ImFlNDk1YmFkLTQ2NDEtNjg0Mi1iM2Vm
LTJlMmYwMDAwMDA2NyIKICAgICAgIHhtcE1NOk9yaWdpbmFsRG9jdW1lbnRJRD0ieG1wLmRpZDpj
M2FiY2JkNC03NGRlLTlkNDItOTQzOC01YzdhYTg3YmFjMWYiPgogICAgICA8eG1wRE06ZHVyYXRp
b24KICAgICAgIHhtcERNOnZhbHVlPSIxNDU0NSIKICAgICAgIHhtcERNOnNjYWxlPSIxLzEwMDAi
Lz4KICAgICAgPHhtcE1NOkhpc3Rvcnk+CiAgICAgICA8cmRmOlNlcT4KICAgICAgICA8cmRmOmxp
CiAgICAgICAgIHN0RXZ0OmFjdGlvbj0ic2F2ZWQiCiAgICAgICAgIHN0RXZ0Omluc3RhbmNlSUQ9
ImQ5YTM4ODljLTI0N2QtMzU4MS04MmMzLTMyMmQwMDAwMDA5NCIKICAgICAgICAgc3RFdnQ6d2hl
bj0iMjAyNS0wMi0wNFQwOToxMToyOC0wNTowMCIKICAgICAgICAgc3RFdnQ6c29mdHdhcmVBZ2Vu
dD0iQWRvYmUgUHJlbWllcmUgUHJvIDIwMjAuMCAoV2luZG93cykiCiAgICAgICAgIHN0RXZ0OmNo
YW5nZWQ9Ii8iLz4KICAgICAgIDwvcmRmOlNlcT4KICAgICAgPC94bXBNTTpIaXN0b3J5PgogICAg
ICA8L3JkZjpEZXNjcmlwdGlvbj4KICAgICA8L3JkZjpsaT4KICAgIDwvcmRmOkJhZz4KICAgPC94
bXBNTTpQYW50cnk+CiAgIDx4bXBNTTpEZXJpdmVkRnJvbQogICAgc3RSZWY6aW5zdGFuY2VJRD0i
eG1wLmlpZDphNGVmMDc3Ny0wZDZhLWYzNDEtOGMwOS1jNTEyODYwY2NmMTkiCiAgICBzdFJlZjpk
b2N1bWVudElEPSJ4bXAuZGlkOmE0ZWYwNzc3LTBkNmEtZjM0MS04YzA5LWM1MTI4NjBjY2YxOSIK
ICAgIHN0UmVmOm9yaWdpbmFsRG9jdW1lbnRJRD0ieG1wLmRpZDphNGVmMDc3Ny0wZDZhLWYzNDEt
OGMwOS1jNTEyODYwY2NmMTkiLz4KICAgPGNyZWF0b3JBdG9tOndpbmRvd3NBdG9tCiAgICBjcmVh
dG9yQXRvbTpleHRlbnNpb249Ii5wcnByb2oiCiAgICBjcmVhdG9yQXRvbTppbnZvY2F0aW9uRmxh
Z3M9Ii9MIgogICAgY3JlYXRvckF0b206dW5jUHJvamVjdFBhdGg9IlxcP1xDOlxVc2Vyc1xSb21h
XERvY3VtZW50c1xBZG9iZVxQcmVtaWVyZSBQcm9cMTQuMFxTcG90dGVkIFNGWCBXb3JsZCBPZiBU
YW5rcy5wcnByb2oiLz4KICAgPGNyZWF0b3JBdG9tOm1hY0F0b20KICAgIGNyZWF0b3JBdG9tOmFw
cGxpY2F0aW9uQ29kZT0iMTM0NzQ0OTQ1NSIKICAgIGNyZWF0b3JBdG9tOmludm9jYXRpb25BcHBs
ZUV2ZW50PSIxMTI5NDY4MDE4Ii8+CiAgIDx4bXBETTpwcm9qZWN0UmVmCiAgICB4bXBETTp0eXBl
PSJtb3ZpZSIvPgogICA8eG1wRE06ZHVyYXRpb24KICAgIHhtcERNOnZhbHVlPSIzNSIKICAgIHht
cERNOnNjYWxlPSIxMDAxLzMwMDAwIi8+CiAgIDx4bXBETTpzdGFydFRpbWVjb2RlCiAgICB4bXBE
TTp0aW1lRm9ybWF0PSIyOTk3RHJvcFRpbWVjb2RlIgogICAgeG1wRE06dGltZVZhbHVlPSIwMDsw
MDswMDswMCIvPgogICA8eG1wRE06YWx0VGltZWNvZGUKICAgIHhtcERNOnRpbWVWYWx1ZT0iMDA7
MDA7MDA7MDAiCiAgICB4bXBETTp0aW1lRm9ybWF0PSIyOTk3RHJvcFRpbWVjb2RlIi8+CiAgPC9y
ZGY6RGVzY3JpcHRpb24+CiA8L3JkZjpSREY+CjwveDp4bXBtZXRhPgogICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
IAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAog
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg
ICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgCjw/eHBhY2tldCBlbmQ9InciPz4A
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/++RA
AAAP/ABLgAAACZyACXAAAAEAAAEuAAAAIAAAJcAAAAT/////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////++RAAAAP/ABLgAAA
CY0ACXAAAAEBLAEagAAAIBcAY1AAAAT/////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////////RJQBQCTNIA6TQIBABA/0j/++RAAAAK+EFF47p64LZoKLx3L1wY
ZYM7TXGN8wyuZ3WeMbZuWNJJ/1KBi+CRj0JhiCQ4GKMwlJczpOkxTZQ7myw3CLYRBoYLimYlhmZk
WgnMiJfAEhV5JuOSKiTYwxaenCv5Xqr1xJcNDSIaXDbfLFMaJSVeYvuq9LdTlTtX58iAFUEEKgAM
Harx61IpEWulKplKplCokshCIOBzQhXpxjXbYp10wqZYRCyyu3FVzKOIr2Bsb4C7XnsKLGjRZ5n9
I+rw8S4riW1ZratWPS9KXgZFQZBoyZcK6q13oMwGtSqaEZf/////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////////////9uWNJJ/1KBiOAxiwGBhiNJiOCJhWPJmOa5iyuh1hdBs0VA
XCYwREsxHC80xy65lh0BcNoywEMio529j4atLQl+qfY8rxv1iOG+7rLCmWKna8yN6/002LtHXue4
6DMDkKAAeIlDy5qRcKduXLc2qZWqpaUCkOCdUM6sb2OAp2p63OCkWWV3Fc5meIr2CRjkb16LCi2n
izzR6R9Xh4viuM2rq2t1j6vSl4GQqKg0ZMmQH22dzq+6QRylf8aSRJWbMGZMifZU4FaHBjqcQMBk
6A58H6cZdTDmXMtTlZ6ZAGCw09cqVZx/4ugUYWCgsDTGS+CMibzrJyheESdU5eV0JDEIOuQ/asdm
l6y+5Ywr28udzz/QPGNTxDxxYO8d0EqCAXKiQI65RDccyevLfSYAg6ZhwMH7CQo5tUOBYSX+Thlf
sFCWJZmv8kGDjC+Bxw4r8581JZPeJANBEEc/w4clt/73Yif279Pu+vmWFjk4sc3+ys39hzV95278
/oiJCUbcaaRJUWWAZ86T/InmHUffaoIUaoJfqCIs8wkAkfkDmgqAt1MdC5fVvVS7OQ3PocDCQOJg
KYsVQCtJuGcnDFUTIhvnVrUtSd1L7XOzS/beSyU5+05i87SFsHigoLDLCxxXBUtDgJCEysXxna+h
XP6RywsOL+BQPKRrIfcQhAJhw2vfSRHb5weGZLMzNWVBALGH9toshX5SW9Xr2CQJAiCOfvwLJbuv
cpSEzv80lt/DxxhYs/FlTM/n9vfGOLn7/0D/++RAAAAMZWBS+zljaKnsCl9nLG0XRYFJ7GHtgq0w
KTT8MbKYMCRVVFJm2tuxYFKFfQa1yCxstX9PYkkzZilW/OVqKcSalt/n9vS21rPF92AncUlrTXsu
b7zLD6fe3/tXzwzO1zUOLGufZBoDQ0GJkTQrdKw0iMdjMiBGvEAvKDAzJiR+pEIBYeLKwZBykOvR
FeFW+VS28XWsNbISyq15WfnytDXr2IInNi8/OGlHHK54+Wew+fPXrqctp2IGcx1+7jFMtSzbeXR6
29NOnrMc5P2923//////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
///9OgkiqqKTdtbdAaw0BMGeFqDdxvNt6f49Mzsmxr2LWM4kFFc+fuzZy1ni6bIToGUNpr3f/vKb
Dcv3m1+1cOH200ENlEEb/joJBYIheJpP06IJOXn5oFasSOWpF54hfCalJF6hwoklYm1Qd7R9DfO2
2mj1kpOQqGF686elmhxaq5ln5PLOrjk+yNi7T7yuM9jWr4bQOy1Fe8U0tfpbX0uj3Xpp05bbsV+3
xWliEjRERQJtt/4BajDzGYiz4ZOaSQXNslfKNYV6TGW0koroJeTlu3Zj9Pzf/Zf0/qVi5/85j/aS
h38/EO1WJPNz5vrAVarW2VRqJftd4xqpMr2nBrhVROXJSSsjIoTjbneYjE4oicfKmVLx1KxMqewi
YDau0lHZYCThKyqEoSy4WXlo0F43OWnqkZG5fgsDCzp97ir2M1xKOL+VxtKx6huUa9qala7sL1hv
nbzNbP4tauvGiz6lvFnaP12oFJJIBNtuR+PF4IuYYwgQ4AuTvGaVsLcOtuTVJRstznLM88bf7/fz
MVPaFYse//Mf3SVc+S+Iaqnx8mPl8VCWvP0SMtIcZ+7cfk5e44SsQifsnF0Cq0P2H/YTLSkjAqZK
ViiNM6XqCnEMrkKFTg9wHlTVlzOQnJ5xi+3QljCe6xbkLrSI5VM9HEdvlh66+rNjNuOkltt9DWnN
9uYay0fqFtUDY++YbuvFD9b/++RAAAAL0mBTezl7aK+sCl9nL2wVyYFL7OGNow4wKb2MvbSJUSNV
VFButlukrKo4phOuOtEJMkFiHKXl7+Xe4Y6SW19b6feXM9fQMbMKtVk7lrLHe7NBKtU81AdDdgV7
bHrFTMWrlB3VuhNzk2N7E05cILBRxtHaWO2tPtNjm3yMDOPieSLHzR85WjOU0rHas0KNZW6c6Xi1
ap7M9HGCs5n9swISne6ixK1lYZo165xCw24g3kzCvnOLwsvaYvnVomoMlPjGfjPsx/q/////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
///////////////////////////////////////////eFAjRFNSbtt/3paU3Z8IFYm7omI9tR9K9
ikz5Qz9JO1k3st1vp6G/Lc9fEF9mJ6oRe7rLHe7Nya5L7kB26tIuZX81UnBvDb53rdCanJWN8Jaf
sj1kYGViZ0uxvsvW6ki3DkYGcfHo6c3UD73HUTjFY4V9RmaitkZ1mO6lUltw6MsdZzH1Ha2zt8GM
9dSxZ4NNx4ntJpSyPdwNtz/cuKwsvaT/OLUrBkp8YvLCz7P/1VaiRqzIwN11t65mbMoU3dBpZVGO
ANmkQc6RzWUrrU8SynplN/trdNTZybL/+NrpMeFc6x/n49hnOrLbEFuNf0eD/EkbgZSqEMlKVqgt
lp+6AlW3P1LpmYP3Mk1jmFXZxPAfDikOgFARPLsoLY9XhHr7IR86tcOeJzKRKpeuiXK2XmFyqqvn
72OoSqp9u1nMOTVYq/oIoOTLn7OWXM9ZbEd8qddv9f+2R930x2u8P02ombMysXdtduw5py3Xbep4
ywY3Bhykc6T4ZzOqeaqW9ioPZ7KmlXZBb/uEXU1BvSXs1Z+r2ltRHdWK4QHD1/2RC3sCG8VqliLt
XOKlVCFmU15K1fe1Q9WKk42BbhQnkJ7DdtzYuWpVHKpG5Di2qCM2pt+d0d+SpycoEbD1kL6oTqqi
Hqy5NqhZltWuTUxKu6Xq50qilKYKpjP3yueUP1AsiWly3OLZRehM9nTctPaRoOmOrkrWV/W/3PZy
pEc8Wi+HpVD/++RAAAALRV7S+xhjaq2L2l9jDG1ZNYFLrWXtsvCvKXWsPbfKYRNWZWTn2u3XMy1f
TBW6SYqyCP9+B5FDtu3PZffpLRbR7pRlct0FffN4uym4bCyHdq9r+/dwu/vBqGF9uq3z5UWZaouF
B5A9AulOvNThOgwHTr7p4lQYlfp4SwNZucHjLKE4hOUMz08fPzhvTx9lpQ8U2YhOsXUjadgyhUmj
RYMmqLIbYsOKQUfe1W3H/XvayHZDbjjXuRPuWfrLnMxzRu/bBSGrFdjTf///////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
///////+64kjMysXdtbuxJkK+IYYc/g6gXvA11+4tKbde/ljf+XA4EDRi1NV8r93m8YBZ4S3XVLb
WP7rdr4ynmOLFKkuXwmNTJ9TkHF4UHC5U09hVMyaVCufWEpE+6ULDPveK61wH47EgzbSQnUCQSz1
w/fPEtDV2tkBeVTFYdIRi1VOaH01UQKV1rQM88YMQLq88+2lenn+yM5/W/Pi65WNQ89eJAcZerVm
7uwMVZSVmOFYynJHCnG03IPbItOAV9IEF1j65ccGrFZlW7FcKCSS75aEDPL+Ea+tPzuX1oCcAfCD
AIt/abn7qbs8ll0v3ayfTI07U1HdMizZgMM4DyP1o0c6gjpZILbLFcy9F+WXCsRX4Vqcexla1vns
A+EIZ4ezmQpUtlmddRmV6qkSpYBCkOkTz5OI4oTlmjIktpebvIKbQ92yHazp1WHAwRFy8WnNjVat
cDwjvFY1OM867ZXtFaqVQrnbkzXfHVHeo1XXgwVvEW718zYgNk7u1lOSOEuNptxdniDbOWlJSICw
8Up+Op0vpI7MR7clV+tSA5z5ZYZX927H87KHYViSwtd/L/+znjlqujnfuKphTSnVD955sMBzoQlk
S6uu2SG5KRbcPYridKmLuLDeRUUvsz27NH7YqJ7xjSVSpYrK9MOlbVXNqdgC3KI0U8ujeJ0d7DaM
iTpiM8FyZ1G+VClV6G0WGWTLg5wbqpWsCgc9skjUxM0dDU6xQ2WI+cp42NRvXUbeYN9anzaNuy7/
++RAAAAKhV1RaxnDbrxLah1jGG3X9YFFrOHtsz0wKLWcPbaxhKSNpKNpJ5s8Q0NhHbZmK3GVIot0
KAKgjbZS4cblTgM7WsyAyH3Lv2OYV8tdrV1US6VcDkvJfxt8yvaxy1qOqUc1ampBLZbOzU/UvTIw
V/YZfWfll/GC4i5VPOzObJpXDUNT81yK9tUVLK7GUPZUNL2ct18p75ulh2pYjMO0s9S0tFcjtmxa
prF2RVLOMtxrTtNhU1R16DLLLK1TT0Sp8JjG/z7NrVL3lfWG8ss7vN47u6synH86uPO1um3Sf///
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
///////////////////////////////////////9bBMkTJUbSTmVsOIXQgFOcZ+CFKwvAp5zH/U7
Llv3DzcF3r+YAAGyvvOWbvcfy+nSGUqEm0GP57/mt97cjqlH6l0xJpbSw5JHngCg4MJisdjr5yC1
XeuIvtKbEttLWob8FW5VMPLK7UJnI3Zlkixtztqcl+6k9GJmzS2bktltLalMpxjURs2L8PVaGfqW
Zyd5NSbL7HZPXmsPzrW8u1p/Cpy3Y1Q37NXOp3VjGtlnjzu+Y95S49zxqsrgk7VbJTjdSccaTag0
pymsmACZBIETOZESBcJoa7VctrYUGT6XtQM6QTJ1K6pp6RuvZmrWreRCMFiC/BacZitnHKarb1Wl
1uBQ4tztGSrAuTzUzpy62wq0+mRndubDmPdOt8yaUYxFQ4G70KU7RU6znLBDJYrjaKN42w46vblS
un57luNtCmY4IaiVN2KJVUM8Ojxl8O1tvoEj+fN94+9R5qyVhY3ExaRk876BPaTT28OJJD3D3qDv
V8WtPrHzvFMalmrZKcbhTjjabQGZNKZCWhMo0EDnUuLAu0t9nLBXVsKmV8v6acpHoKgYlWnpqjxr
Yc7k8a1jXAas/M7Z/tNW3MXJ6/AoYGm0rTIgNSdJufx4Qsl7cV2WBOJZyZ1DRzQ9FmWwlsS4mj1E
COsy6LufijQs3xNFGXxsGIG2LA35il3XR2rynN8fRJktHOg3TWJapU8XxWGQStTvDQQlLrtiYkmX
JSK1VptTwo8bLn7uoNokmNzb8KB7PmSeNTsse9ZIe8u4tbavJazt5q/3AiY03xD/++RAAAAJ4lhR
6zhLbseMCi1jD22YWYE5jGXts1SwJ/WcPbbNEqSSlONpJsqhEgV6w5eIhRAZ6u9s3gFrzWlqOTL3
qgllCq4gVSyynnYpLMssO6lqmBiiyyX4485+57WOvuJZX7yEERE0dQMLmAciXEwNkAPS0WgMIz6x
Es0gRNClYeMNybYTYIlUK4NNDCR9QlULylRpk2SSSUGYPRL0Y6aKViSa02VFNVkxbkkbEyCUcTaZ
3bis/nZXJ3T1iUqYnvTGBLxIOFHjP///////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
8kEpG4C42kmrc0ylaaxJSlAsXug+7zU4JWGdZoLTaVu0Mww3dNCW2dzsUhzVN/dVY4bmvbnvH8e7
frGcvYaSikfC+jhJ8rizVkBTrBVPbliNdJEyhNI8ZiiZVpqLk+VjCm25Kq5HMKnkV6oPl5HVKtPU
1jmPQ/lU8ULgf6mZ7tLiY6MkbjkLq5zxkXCcMMaqXSfMSK+aZmSBhhfMkGqmT7I3n45PaSvnHcsO
Vun6Rbo8J5aW7JC3CcH94bexRcaxd5mt7Wj2hOqSCU0o30rWlbI+oZIlNBWoBIzRaKJLUVLX0c50
10rodmQJOl9WC2b0a+zN26lXBQIw0jH4KEUrozNTNaOzcJntV4ow8v5A0Ts3Viq5WJpLGayNAZiF
SwUNL4W1nu+ZkNnWD+T8zGZZ4OZ5mg0x2+EoWg9WxHl8lYKMK8zsM00dwWGaSROucCVmyqG+rEjM
s0ZxWorxlc6R5ZoMOzVGjqaLl3RenhRIvmbr4ev9xnuJPDnivHu55L4mr9wa41msLes30/rRJccg
TjaSfWsXUjHUQwIZTPcU4vLhg6BHIb9d8mWJQy1ZYJ+ra/9Wg7HJTH9bwgKqc6F6GnWbmNaO5yGV
5VrD7pgUe3xflYrCuViANcYKEJoFAQpzSKdIIENZoK4SxknMeBfj3RKLH+REIZ5KC5UMO5ol4MFs
QQti7XUZcrx5nrVoYz6OlPHM8LrOsOkc1mKp3BPF4jHM5q08mR4hK7yr3s14M7UtsZ7KllR8RcWU
yw6zFbtuChnnVzjEfPGNpVsRO4YrR7Oqtz9le6i5iN26Zu6Y/1D/++RAAAAJr19P6zh7bsCsCg1j
L22ZUYE/rGHts2qwJ7WMPbatAuSSlSNpJwlW55Eg4fUk8oDke1mjDKjMn0gaGmgS9pLYXdNilrWp
mJxaPu5T5aqrTSrOewg0I+ks1Pv0dPPtigWVJK1ZGf5bVIdqyh6JQK7ViuD+IhXKJWMmC3qxFTGe
tVJfDgJI/Y9iDrURMOJsOk5MtQC3uUyEocqEG2bcj2kbGQ82FRwWZqT+1BS79TzOd4Ccdbbsx60i
QrqKDCq9cFeu4kOqqrSHqHjU/7+2YT1ggU92rFo1YGV6W+Z8UrJmd7op////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////mwpJJUpG0k3VR6cliaP6
z2gi+EDVwK7WI05fkjYE9jvxFpaxTMIUutzdmNRmHovnqUorlszM7Hh3k5YxuZdv4y2ALsELZtwt
nQ1WKVOrllQnKcciREkZnJlVGznVh3SLlbYy/wJoTC5zl/Z1QulQmKKzCbqm2SRYfMp1sUaOf2as
E+GeZ91fAdUVbHWLGnkbnHFmaG9qyMFVdBiSxXjO/ma6OVLw4rbS0LeY/tGiYpArt9jMasDcbefG
pjwM7g076NBOSSpyNpJ11oQ4tmVjkSpQ2PEiM8cpNdtUFUI2VR962dqGz5leq+WxmHG0g6WwJldo
CZBjKF9FkUAMXkFemp5mIu/1326RESlbgNCUuzISvHizKqO2MIUNDHOVWM5yHqnbnzM3G5DJKxIc
jT0SCc7EoEUiaTrpoaBSW5LO21+kzeYKquG4tK29ZIa0zp1XMUBsjNkaqtZIqmgx5pTt2wvIrhiN
dyi3Zom+9it81UrFz6s27stbXkzt9Iy73pjzAgao2V3PE1nwtq2MgtyShONpJwWyCClV5WrOVYCJ
8XpFXJ1va5rbuvHYi77g1AUOLOp61GsMViTyd/ByVMzbQWGymL2OZS+hjr7yKH4IhlOqVwW0DHdj
pP4mqFJtVYRYONMHW2IY+JYVJw2M1gRByKw1TYLkRBGCYF0VK0jGo3XysOg8ECB9RBlTn+iTPH0i
G0sZ1l8L2c7o4GEin5owHG7EqjAc3FCVY6RSGw3ilO9XvTQWVRqIwrUWGhzI30b4qreQVhZf1Vqu
eP1a1wo7zFfCVO2KZja8Nm4C4ixnNwg+zdtCf1j/++RAAAAKWlhRYxp7brosCh9jD20Z9YFJ7WXt
oxqwKT2svbTMgpxt1dSzB2YCpRkTR3uBFC+aB6w661ro3J0p1qYF02GNKXypsYwQjRP85uku37sv
lAVIGkZHGZmwAMtl9etNUnamqft2V0lntZFROn4CrV+md0Pc07Qbw4fmkUDQr3NTquWkS9okRsrC
jv3Nrfra2LmoyEI2O5Nj+YnighRToUKfbFTBkjxnsO1oGdvMbb6QPH07jYtEea3mmrv84xA06p48
OJa16Y+MarbV81j0jzh7D+nif///////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////7UgN
Gd3cu/bW5c8wkuh2Xy8wUc0MbGgu09daRydKdagiP7kKHKqlrjooWRC6W9bhErke89MKLYHB4Rh+
b/Mq2HbFSbyzlc5RdevFZZjbEuo4DmqQ1ydw220VtxFiRFlzclKty0ZM7eQIErFHZ37ar1tnNNzR
ihozRI8NcPIEVkVMOizLAvthlclXT2apLN8zZJCvGfUjxHDFtateHWTDFiJvcZviWnjY+IEk0u4F
61zSWHq2PT71nP8C8QYkrMqMTfvtu0JwGYs4htiBdofdrep5DDUPuwxyGcojRw2+4NDp98vcjcIs
csXY7IAJiixGse5Z/jfmLNBfwZLZnzfUz1OzsNGdrmTSgS8dzlQykj9cs6pKVDC/pA6ISGppNsSs
V7Aezo34SSNB6A8pdNIeTlsORQDgRiOfncbiEqV0fyAU7twfKVnXDMzOnbe2OKlP4rEW2nsqD+WG
JSnGw3jMUSKuHByqqkzt6oFKjnBxnZI130Zjs6jRdsmmaHE0zu7Qsv48O8WA14Sv6JgxJVZUcnff
bds65FkttK2WJhBI9Z0XsOVT1HkiNSU4Rt4waDP63VqQ3Can3rsfjIMpUIjW+5f+Nqgk0cnpQvWc
o1zGbVzpxqtLmBQnCbS8aGhlWqHBh1VLUfKScGo3Uql2pwXNEkjU/CeHBBCApdKPy+tjIhh4Qk9c
9EMer7gxKjL/CQQ2JAYnys21yOKtRRiJ8+VMyJ5YfPUe1se7PHiQiudVcuarLYvpZ1F26tDhWb4b
i7pulbQ4lYbuBC8GPDvExLIlf0D/++RAAAAK4WBS6xl7ZLJsCl1jL2yYoYFL7OHtoyEwKTWMPbKx
gpNJgptySOCr521ZXDh4kKB3Kd22IvJPamYjVp8qehQAT+sr1WWQFj+v5mORM7ys67+OrmH17WD3
3eriPNaKpo2oinupo24U8GE40niagQ4CtZaq6aaHSLt1rdItk8PhUxj+cFcdsdmTScmczBOhVoF9
AfJpFMkF+oXr+DlqWmpuYHN/ldaVbHaG+etVrR4u5rNi4iub941Obu8KHWJArB8S7uWF54NocW1Y
8FmxNGzPusf8t///////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
///////awUmkwW25JLrQlrq7cl/iqMHqbnTslfif1Vm43ayp9l8JH3KdryyAsP/8agpArvLHD+4/
KMrdPTYLjxyXEPGpm6NArD6mphqZ5cOsvnWMR4DKy9mmmY4tcxPiJLO+HIqXxftqpOx36oRER2UK
GLapjQoyaYmCDKqX8dj3ZVQl1EjscrZhVq+8OdhbrWjxdOsNi40/yyMEdVzsVcPKUbdUjzw4VMQb
QXC3jywt6tifdY/5aZQTR3ZXC332/XTBD6s+bHHCoaBzJZDDLHFlGT7VYY+RT78ixpDhcsxKQyCk
/n1G4mm6a0my/ePft2qO7bjrKLVePpPI1+hKqVioaoU6d2qPBRkFqP5QsEBac1KW5UKFlbG2ze/W
UsdbKfCiP8cRHQDzcVZBQUBgXa4lkep/n8n1xqqnV9lQwR3KzE37cI7i7Sb1mnjuLKoW5EzwlhmO
VcxXjBAlQh0wtyZZ4D587iw4c8lNRI8B3mBm1Y+I16Uh/EdtS365ECm0mE5JJIwWJMBghu7PCAYT
jOKLUcWGMpVIYhhR9hIcKQ5XJbWkM7h/PqPCbdl/nNl16vS0/KO3bvRu63S1K1s6DmTR6h0mkcB4
GYf1DplOCGpS4NbAZxYVw6Q5PoaxKhAMrU/kfqNAIUZcieP4/xjDU0m2VDIprmA3JFsjzrhF1SSH
qZ7CSKLYkAwP40J8/dppVrLMd+Xynjva0YmvcJktBgzUVGLoyidbki5QrR7xIba5wIl9TtjvwI8D
V/GZ5KQ84u2rX6z/++RAAAAKFGBS+zh7aMKMCl9nD20ZmYFJjGHtsyiwKPGMPbbYUTRnZWL3223X
lGoOYu6jSk5BP1ik440vgqjq1eVdWr4ADXqdtZz1vWudl4iCGgX9Oaz3vuMvsWIcr2V80lRcrzao
3kJgf2owkDewllygLpmlbI6dbFKup4F9LjUODZqjN2X91thGCeCwnFBHYqNmyepBIObe/Wlavrpu
3RTvWPM0BZgRllwg5jMVaZbn0Ck7t41wmq88KeLXM9KvILfvLa/zaSrhX2c4r200SjHDZbbza0PO
X8X/////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
/////////////////////////////////////JUTRXZWB22u3XUwGDGDOI7SMgfSvyMOtL4lR41a
9XkukYEPblF+3Xn7djXO21DQfChw/u//c/KJBGL8Or5pJQi266HrFIDHuROi7sK4VqeZDMQqHhVo
apDBP6G8X7m9In6xl6dPOc8dHTGihiwwRJ1U9xBJiiDcS6thsyGym8rNwFOrX8VYjIa2JtlWG17O
im2JBbk9AbFpaqytiSvGZrxaRXLT2ksGFZ7O17bquFfOtRXsaJFXlPDWa3iwpL5y/g/qrQKcibX9
XE2WShscoZeSQTbiF5mzNoFk7lNIhTNmDQCjIOklm8qe5Xv4WLnFKWIgH60bVLvmdHqW0PZXTX1f
Z1FXCXS+6upnrLHWxyn2oJ0NIUhS+PS2o0lViLXB5MhflUSFQH6zIefwtyeVcquVY9RSn+aKnhq9
dvT5fl5PhWogui+52TjIraoIxyUFYayBbz1eQVahSijIhaSrgzKSZmfx7St1Ijc+qq4UzKnmOEuG
p5Bs4YbUUnU+3N3m7fu8VXv4MNls4S6+oEsBtsQKcaY3TW2N2FYHplDblSACG4m3mXtLYPa04Dvs
XfqOtwJWVLv261Wtb5hxuMhE7KutUv4Wr9+M3cpumn1RTPGmEvJE6dMR0mih7mSFRry+rUOQqAXF
OpUtz48mA221meMcKVFK9iQ5XfEKc/kqi2F/Eds7au8q1FMNFIp6dgYieqxpK8bg/CKJrEinwu1C
ZS2qUOV54zLRRNbM+fQLZmfPmZ4fbc8UKeurUgkmWI7dYUpvLlD2Js6ojN+H8zGzssdU0miwsVgV
gNr/++RAAAAJh2BS61h7bMFr6l1rD23aWYFFrGcNs1qwKPWc4bbRFOSOFKNpuJ6tBbsvGDWjioQ5
4FZ1deb/RqVuBx6dUc3GQbF+eazlElqa1nlDS+TapelTWU1njhna7jhXTw1i46bURVZRBpwlaX0h
CCbnKRPM6l1ZEzvV0n3pyt6iQlmeRaMzRo6ledThLVcrO0sYKsq8UUadPMKJexWWAbx9rm6cZxzL
KfRxbVLIhyFEuXZ+HE53QqVTvnujOVZ2HGrXUqoYlp4uDqfvDShY7YhKidVMaEr3sBeZo6ta5nGZ
XWwzNum9NN0VrbMf////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
/6Mpy1tNxtttsrTXidVhbou0Gk2pRtosSym30+3Pxd9H5AN4dx3jhd5rLtqCi8oim+DexrOGs88L
d/ePJKPIqUrjVcsDa4H4cbc1nKXxNywpHbefrZHfzyH8l8p2CqkbO8pZ86isz8uTIrSSnaatEGbq
424EqQ5BLolJ2m64ynYhSqYXKK/KpxXaHPT9rk4lU/solu6ugLliWWBeV6cV93r9UK5aeJB3NAVU
KaryConXZrRa6xCj+Vxrq9rbzm82PKIzYSmrjSsjbis8IjaCjSl6jqz6oHHZGowyxa7bT67pG5Sz
5Kz4FaNDx1hnduYXZJZFFR3kzG0Ab82t75vWPO9+aQX/G1Uir6u6+TWHnjLwRgG2a5hnGYZjupXD
6uqORPU/48RctSXfqlht+n/jEtqt3WLSSdPWw1mCmvQFk1l/cqs0/8TgOURWKWoM3A89LL3K0+7N
bKkkUjrzlFZlMgszkj1MVIzCoYoJXal0qoZulltWW544TWNbcpopq1fn7UompPyvT0MVsZZ2N2Z3
udzKW08m0hTuzjbskbjM3QlwKAZUhMHaTTaRTeMrAWYkW+bjOU3NrCTbGWHAaxofP1+6DDOOZIFh
d8J3AyN23ndpM8uXt/XiQKHrct0kzMyGcciH+PpDgXdAD+y2GYjHdwt+367biT0jwH1llNFMqsFu
9Fn2lcmeNL2SuMKjbAsCyhtotaaS6rSIoz512JsDdCIOIzqITsNy+KTmV+kq032L8pfWlsZUssrX
IGlXzkRgaMSyjh6FTVWZxs291ZbOzGOrspux6/Xjdqk3avzN2bvYX+4W/vZZ1N2KeWD/++RAAAAJ
0mBS6zh7bMPMCl1nD22ZfYFBrOnts0gwJ/WMvbbtlOauOSyNuNYZ06ip1ggoAQJj8CQ7uphrUaio
Oz4BILJobJFp/BDANKdn9XbXKvLsmp09wE4BdCoGlunQRmXYUVeWxugvIhjJHnrKWhvpZ6zqpRRn
WCbD9T7Yd2IDqRxPVsTjkkC2sDkqKPHKWA4t+n7b0spj8gqBfqc9GaWPCiHgrV9nY2hsaPdzUDqE
ss0NY08cm2rPPajFDewMRIszlCrB9n8G0KPS1KxIWcy4ngzyv7ZxBj1xtxiy5xSttYrrMtf/////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//uFO6uJyyNuNYgaHExxGEYRw4aT4LDuKnW0xFkBBpLAphaNH5FNRIIQBrSG3lVrYVdbvbeNYxwY
3KA6epS02HK8pl8xSJbjonnpqLg+WZhwqkKfsMEWIkqLgHcxs0SZ6erVlmThOUQqq5dPGF0gUy8V
650a6KWGNDJcnPOrmxnfOikP1dx5YrYs7uzpp7CQmRtVFHjlvMd/Sz6O6aol4FGbcXvMs7a3NU+c
PIkCS8rfjxZ/BpmSLH1iM6cWvVsXtqmtZ8WpFKSSpKNpJw41VfVOvybV2b8Kkp0eLstoshQhk7bK
0R9EhVJIFpUX01pvZJGmv0liJFwRACOHGem7Eak9nVzyxo5b2YRptZrChTy+ctCVI5WLtdJZsVZw
KFF2V5msSiYltEoQmoMGzkv4iuFnahQ1qUSuR5GCWncttZbU9BdJA0m1CnSp7xHPqWVJwLVkNXKG
UUqwzw3JzX2JzY1dFi4VnZIiOV2WOSHGexX0KFHWIlpmyK6jt8ythNy/LJmE+l8un1GZ/LSO41w7
ereSBLbcKUbSTaZG1GqqmijqvjndZ0Npx2YcZA0CB36ZpbX4z4DAxLdh/pDNONdvaplykAh5ixW7
EaSeyx3axnp36RGn9xVDOdKhSo3ksnk/IQtQJdDEouV0gyzbjqlQpEj0GQ5ItOHUdrDpeU9ThLyz
ELXjXB3I1cINOl1UyYYSWF+N9TE0habU9ZcLcEQxVXP1+cG1KqC53VTUk3a3VDoMWOsQVZY4jKjM
bguWqDAZo766o76Y/KoyG3yOMimMN+uI8Jzl8rCrnB2u4W47LFw7erb/++RAAAAJtV/Q6zh7bMEM
Ci1jD22bUWlBrOcNuycwJ/WcPbbpBJySFONpJuG5UsX0soqEChoDCCgL8oQ0qfMaYG/6lFlmTWXC
Oj0U4ctVZdZ3Lua6wKVA3sMzeOVal79Wgpa9K3JGKL3Vc1n+zL5QLb5WM7WhabQ17huXkRAcU+80
nV2cEOd8qKqI72ZsbdqBJqc/nE/04r1OoE6txo0VoPzKeSi+k8KTopdH6m3BtRGm2AzKrW5Xb3PV
8GdybYTG31cYjBuKxYpTOYuHH5hTyvJH9Y8JwZ3Ol6RKQd3vLuS2osOmIf//////////////////
////////////////////////////////////////////////////////////////////////////
/////////////////////////////////////////////////////////////2gVJZW3I2k3TeDF
PZiTGiQYP83ebT5h1FGga267uVIAZzGwodrdi06L9WKOT3pi+I0Jlg4qYNPn9NKc8atzHd2PJZUf
Z19Mzrs2GluYH8clZ5EFOVwTymSTAjSVlsdnK2pxr8LTxaX4Tc/qwMbWwHih5cCfoWQgoVO5og9S
IgQTSPBcolCUhBP5uYVVAupPK3NyqxuDPBg6vm0e9m+WrqJA9IXiUgwYuK/UKNbEj/F4Uzm5RNxd
UrG/baT49YdMQ91opOSUqSRJNMFfUBtCX6XKIHTiISGZw4jHFfO82zPWcOU2B4UjwAc+kptWowvp
4578qqsrAxBAg5L8612zKvhuPWHboYkiZL2CO5HoFbHMQ3AtPTPdBYMeiWktSsFYfAkANIT8XuoM
4qs6WL4zTdXGgNKFlTXGbRluDcpMrluqzYu6sZmpqZvySNS7OKzj0wDRvDRNevulJb8Th+NQdQPn
cfyO0UTilemzpb/zdPhGqV/6X7MZlE5aqzkhsz1LnP4UNSvKbt+Jdxl1JYynKapLqW9Ws3mwoLgB
zMiJTkcScbSTa7AS6FhlePmVKzWEV84kMq9Vjf5kyxVhGvOFAaAcEMgTOtXrRKV6zuUoqks2INgt
E3qmmc5rcbjfZXnPp0X5MWBXHCUakV6lb25HHaDNIeZzdVXup04VCFF+TSTMSyzbT88HacVVCeQ4
aBb1lyDhcZGxhfr0OO7UrMfLG2HewoU+Mp+/X2NidbMdIIYi7x1BFtWrE0v4+lqKxsMVQqV1FfMM
ysgI/3jyseIb28ZetWNFcLQF1iFBibxFtBtjV8a36OL/++RAAAAJOWBRaxhjbMkMCi1nL22ZCYFD
rOHts40wJ7WcvbLRAuSSlSNpJrLXU1FlHFqvAN9hEhbd5mdv/CoxFX3eSq77SYEq08MOLBsaufnq
dWkZGF088Lef5fUnMJFG5QnLJ4YWFq5SQnqHSgfXAcI5ww+Xzc+Ek6VLo0G7iwouuwI4yUkbZKZy
uH3wsOU1YOQzBcuJjB2wrOTtGWEapz0O1X3KJnSa/HEWS6/EbIUcKbf17HKc/WC65uVC2rUnLL14
WJ93q5A39HaQxR3tLdN/do//////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////2MpySwqRtpNu7Omusgh9QWCA8VoDevG/T77l0cnX3fKcl4jB
aZHXbiEpq1q359fVdxoYFv+4X6fusIciFiXROIKOvM1h4zQUUpmpxTyccVkzDyVjxbU6rZzdQ6G5
KdCocJ4m61or2NyXSjgnepXxwp8RwmKmlUjid47D+P4Og7BMyUEvJ6S9Nl4W30WVrjaY2RsT1Ea/
W2RKnezxUtAtK1VlgxtuFcs81m9iZ5EMUt2LCtlZn8N596+ozY1zwHGSHSPLbb+nv7xL2MpySUqS
RpORtZZwm8ok8AzQow6j+DxwkGrG+rIGUOutvJsjAwCSK5z8qaHFrjk/hcbJAR/iWSpcrOVnuEPU
1vKGZSJKfN+lPpzjyNytfoZk6AGZuJCq1aaRlnGq4V0OgGaIsT8hJ9JQvROpD1OEsatbkNUSdTyY
BvsJ2m0XQ6EyN9GGUqSeJsnKSbJnBG4lbo711ZVP8YpAmpFeb02sqtT0Zwtudklvq0GM5Oouc63E
h1vfedxtNcslqetb7vNmPi0GTVZ8zVgRolNyQqW222Rspdh6HCRsJJh0BGibXU0934EaQ9kDs/uL
wWyi1NblcNNTfaVRn+XHojxtylqoZ1jTTv4PtKqbCMwChU2zrDDYUeRa4URkx00kw1ACk2kFcjIS
44zHMOMcRoK8PsYRViwoSoDWHqcT/JaZay8JSki2n8bAtdCel4L4Tg9SVnAUxyj0MZKT+J4ch2ng
dS7M5Vq0iTijIt5ZVsydViJUDGvolOlhGEpikUxdU8jE+q0YqjtVRTHKsq1ZaGNWItld2d13Hai6
vV5acGZhrKx3cXqfuf0rA8fzysvav1j/++RAAAAJ7WBQ6xl7bLxsCe1jL2yZJYE9rOnts2MwJrWM
YbLNAtyWEuNpJtTa68bBH6YYWGHkcahc+wZ8aV0HTka531ljvtJdJ3bH8iH2c/3fVkOItNXLP9fl
uTYZY08yyS97GwppDUS8XbEqm2hRpFOQ40y6fpNxS8NTOlM7UEFmy1Wo0qtwpV86TynPpBq7bNSM
u4DgrqtjGznIwuTUwWvvvUgxtHVkfvpU84woKpVypfS5eXgOMWHI/tWzi0wdWo0xH29K+8GA5wc4
/vGtEhwnld2rWbGY1t0e////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////////////////////////////1kFtyQlySSR/2kr5gOmZgVKBc7eMeZ
JbduHVoQ27ztwy5bWwqNFIBlXaRsEPwn/3HnSOAFGm1n+v1nRc7Zlddzb2bG9ShoqWI1wlUpV4qz
9YGW87Eu0+rZFGknqmVyoYZ068nkTbOsRcMasP4/0BOpnzuRmezQGKqsu/XENy2rHKf0ZUgnzxuw
RpLPVFFcnri5KmNSG1b04y1xHxu0V22xW6kaa2ZWfbCwP63ta192gWhTV3PqtbWtveoP6s0EpJaD
I2kmvhoqH6cZIHCIaOEoLgxlIl8ocQcUBUuiS8YJp1MzVwgEZa69cXfeNPG9v9+UtCM2UjUu3rH8
PlsimXpkNKMgYfuucNdM6eQ1E2TjtJjLb1ybh9JNjUBc09ZStR1LcBCGVQKpMQ1OhTjPRJTNZmuR
QF+o+srHrMni9VNlkWlpac4rbaAxP3BNMUFd9EqqMhjasrSuTdu5OUKGv1eQ2BjrEpdsXVLN1mKC
yP70mvA05N8ske+IFYEJ88w4dPRv749549RBbckBkskkUUXKShSvUNbgFaHcSc9RUrKPRwe1LrNR
tn8DJbhWwbl/XrfdrcanHM/v3XWPflC5dvWP63i5UZZnKoikW69aRTccjrhQiAYaci3EyqVrKqqq
TBV3w20xHNc0XXy8TDpfSQw/r2RaCIjAcKgCh+NUkDsxo1KHilNHAdSIy5/mpSt6YhLmPSKe5BdB
EPl8MQmHsI/RR2LS6WV6WFxqHqezTT2u09y5frZ272Xakeq5RrKapaSnjWtV7HZ67P63b7LMbkxJ
KTKiqRKtq9dwwztS/9b/++RAAAAJdWBOaxhLZLpsCc1jLGybHX0z7GXto2gvZf2svbCohONplSSS
SRRfU4uWPsKTJB+CYDuMuZJDbI1NoacyMu1cYmQRh3drPLUXv//4KPnjK/ory3zl7kqsyikllUtk
8/AYG0wNlQDogqDYCqnSYceyo2AqhMChEdNBqhsYaQiIfeRzUC4jE6g2oA4qBlYYQFy4D2KxgqLr
wKJAppOVTHjJlJWUzLxRVDqFuIJrTJyWBAjfMsjXIXsIyBeDKHyRrM5jFoYovqmI/OeQ81Lg6Gz6
upf/////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////1JJyRwqSSSR4M5SqWC2RRMCmo2CFF2DRNeawz7MQfldTYk5xWVlte/A9/rT4t3
m6qf4Wzhp1bWfbt7kq2/lJLJYvJ15eWKmIHy+HaEpH8krVpskOj1YZhzbxIPn0whMPuD8WYD9q9D
grlfzo7Qj8qDrG8eFczJ+rxwK43bK0DhwjTrWz4sosiTMVNyYsePbv3LcBfP3Uywro/WNq1tlC8v
R5zLWma6uRsYzCu6qzN346QON0ZyKm/Sr66UIRRmdYC/2tteyBke3VYOmUDBmbqbEEJbUiiy6Jx6
1gXjU+wZOg1ClMpyafiGqqQkMa5u6ouF4h4aKY91lLs14OOxFssoZikyzmVHSUhRktI8sJbhX7r1
CNKZrTDCglwukJei3nmfw47nuhavLnGfQD/L6r7nyY7axMijV5KSIZC8MUdJG+jB2munWVLot6wN
lXxoxIUWMznMnlO9P9zVD0uTArH6KRK4TURZV6RQ1QoBMK2Odq2lGdqb3M6sq+d4nHlmmB87zFxE
zHlp4OoSxWJe1oeYIa/VKEQmysjF////NAbkpWuxz1FiCCA+aeNIqpHE0l0N5C14vi37hKgOARd1
6PUEup2Wdy5dliLpxRKwRDlqtlFtsycNXL4xhqsZhmgMU8TtFxH8oSDEDO1JKYzEKXB/IQglcxF1
aC7xy2CxqFIqtLqpO2YjBVrM6T59rk6okEu5BS8HQ2TrtgP8xSem2xociiduDAwQF0dKy+PGhxD6
L9VWs7mqIqiZWRvLknVI2RnTCZqGqkrKOK6YbtD5mbeoqMb6A6szKqF4M8N7rF9w2ze4rE6gxM6h
XlCZz9D/++RAAAAMaGBMazljZMDqib1nL23UwYEzjOUtsp8nprWcsbeNAqSqEySSSV07VgVKknlL
zADOAIiLbxKRYgGPawNDCR5ZV4WbggBPEPDWbn8WjkZgplWVrBsYhLNLUmHh3Lfd93Za7LLMJiKS
UDXDpwvFwmHhcJISmo4mSollgconUTq5tUSml5BA66erFpyEq0eymfOskhUrQjQyTny8oLC8HQTH
y8s2P1p7g5HS1taaFSMxEkxKz5iPpgzZcuRJPNIClB+HLjxs9DdWjofPwlcqmLi52q3V7fUrZ74a
93Zd5d8ocD3Whb//////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////sRTkrpMjaSVVfbYU+EpFnAC0
BsF22WMAHgBYdcrH0s2svyzYtwrAHlr1zyfZ4IDiUauWqSSLHAA40vS613v7xe2WSF7Wxp1Q/SvW
xeRTJFZD9JCXFMnUtoeqDuhWmgyqWxzKo52V6cqVREGR6yqVWuSUu4auyI1iXa0zoxkXRnE6jMaN
kc1S6hK5VPWNtcFNs5VbVFLTasIZmR9FmYstDxcPr0TrIrneJc7tpmd5b2ODAZnsWD574cGhriWS
eOFeC2IFyx2vpWdOVmEAxZbw0gGDjZoQE/oIAjI0SODpWCIJIchBWupQh8cELs0ltprY3elTXPuW
guiNEDI4Y5qK65njq/T7odx1tOW5NMJCLaRLRSRi3Eop8IqER9rbMjuHTtKl0K4rQEMHxVsFSVbE
qzcyKFKZ+mSVWEVqJ5ikhYcnBfYnVUN74sy35PaUhNKrvcZVZQVsPlr4zqWb7uN7UPGf2Xfd7F1i
BctdTkbRKfeNpEDSS1i4qCcjJQHUqqiaiZgiBQoQGKUsPc5LwdAN5N36mb+x9+qOGNatIBysYsYg
kaGn9/VPexi8isSXF2VaYzDZ0TooypVcmjdPlZMcIi1iiVIIxvB8KkbQFMzaOR7LuGahKhKs1ZU9
JywqJuWlm9SbBt7KRJMcazH21q2kW0vf93dnJ62ZK/6LMjt+/eerjAQ5CGm0zxY/2JaXKzj/++RA
AAAL0V7O6zpLbrdr2c1nSW2W/XM5rGmNusoupzWcsbexlS6ypWNpJzFCIyFqS0QElnB+hcGQoQ+q
9FbSIWPAYcg9H1uigYKpIempXRuXlB0/rPSJpYJhS8EA5dZ7+sOuhBr9MAYe9zS2ivzSuNzkkZWJ
2F0AuStYjKoVlxWKk0WSNMjzM9JFViRpgjcJkCydETAjYNJ4eTC6NkicJG3lGZdEg1jULa/Rm04N
I2D3njcP01LhAhbUaZgsguFWpaK5Rp06gnbUYIMjuSura4P/////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
///////////////YintXU5G0k5qbSOZJTkAKuBuyGapAA4KrSAEeIBoRlCRTXoZHBAJOSjt3JrdZ
7Kf95iAGSmTD5jQg5qzT6p5JTxKL1ngfeB4dgmUkQrQkxGQMHgOA2IDRIPBBFgXLmZJisAwjNKI0
aAmDM0CichAmZI4AUZiuoKoHWDcJGS5OvF6EUI2yipuKJC2g1hsj5t6cTU2RwuRwaYYXKrIyRAVu
j7MEkHYq1Jyi+KWI6QJxajCDrldXDv67EFbbKVI2knfUfSoCNxtA8UgU1B0GiFyAdcgU7TUE5km2
QKVtOGBJg5LK4hDMSmobf6Lff27Rc0zakRgm9v2Lv93B8pu2qa21KlmUizh7OzknXZKRrEdGfMHF
+Pgbq1y0kvqnhWuLJ2JemGGZ+jbM1qtlRVeW6LSWWCnZcw0e+nTLoCkjXlpT7pqsPo16V8/x5BQ1
9IFTbN/ZcvaKi5dLjibIlFETllzaebVXZ8eQP0+rdbfSHDYFdjKl1dKkbSTlzVUeAMW9Zhhgxwpo
LUMoSsBwYMKZYlax8OSBgTot8MDiGOI4UsSjj/u9f+180SDmfmgme2/e3+e5+hoa2dG4+MlPZ47S
pY49Og8YOlcTCa6g2Es/RxCTGTkxDVMlMr2PLFdPR072NxZqtcw6+eF2zSKOJ5mM+Qml8ZktyBEk
PqQwn8fLozlXWi5e27i1Q/Cw5bKsO5B3dV33rs/KKPP+zX1tWrPxxTztEk7/++RAAAAKiV9P6zlL
bLYrCc1jD23a2XVFrOXtuvauqDWcsbexFS2yFSNpJwI9ajTOnATLKthmlp8xABNhwydEkRGfxnmF
RtXpNSh6Lsll93P945/SQQcDxfepv879D2XXIjNSyhYpXtIDgBFCaQokVahbBhRtkuyC7xhNozBi
lwNNbp8SJGgpBkwJD0MAIiaWJESk0xt0RSkI8aaOaD+oCyIwSNuRtxYWIE1DqyOZGshk6LTpMdJp
n4jbTT7EYL3Kc9Yi0tU3Tj/kfOV7XXT/////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////1oJyxwGNtEpkjO1OmGO4keWMFl0aY8GDSScV9lXK2K3XYhSdM1pV
jVkdDdw5+9TFIctKZ4b5vKr2PQQ5PZC+KVkMwNEhIZaFTGHrBHPl0rXA/2BErB6qs9FyplC3Mi4h
kuY4R4IelXzkd0VlSiATTPFJgqmpdJxHLqsUzYjYhqkP9GIdmFGg0gbjTQIeW+PeJZgy8e7jx2+M
9hVrua0TFLRa7f2lzqalL5hUvevti0uB3GdnL589pU316e1sjjjOKoYnoSAFvU3h+aGa6Nt9PlFZ
m7BEbXadBMZR8AwvzXqTj2vMq6E67x+2sBqYk1XrV/3zrEn0a0wNf6WrMWm0xdTwMJPjqPMlZ+Fs
PcuJ1IFuJwQG5JlXQmSpD8lP0laFHIWwkJilS1KlVHODdMQmpPj+P4zkgr00ZUCDFFthlSsolFmE
f5eCYmokqoqJMXwvJxqQyz9OGCnT+OmLRTnST5UmOarheir05sWV6DqC2wmGEyyWliubj3szdHki
v8wd0jtszfSPTVYmprbzCvIVNtclbI24yZpKbjZF2DQqDRTdAdOMAyIvSuZYydzx3pIqk3U0229o
5qglr3ute53jzvwC10Drut/zXwFDEBRt7mEvDLrRyiK1xKI5bYLidaTjlwTi7UnH7BCUFTzkO4Co
JBBUjyhWVF8BpYWpICsNDKtEjRHp0SfL5ZOVY5EtQIKAxNqsnhQLbB+tb5ahGKzC+taNDcixW5Bp
GdXOjmVJdaKuOrLL3T9T/ONL0JluruTdl1DYeg6uTE8TngD/++RAAAAMj19Oazl7bqiKie1nLG3W
HU03rOWNusMqpj2csbXRhO2ykyNpJuWjYl+oC5yMo6aBynTdguq8rHggAmGYoXpedgatyBpyZRim
473x+HK28NspagZEokRYy/XNcvWY9N0r8xys+uzrYEKi5Q+Ocy2ThVOz/S8m0ggKNsyrUh1uJWvM
qvUB08aULaTzcnBXvzoU8XKsynlIuppFe7g5qqHqoZVXqMoniKsysdZVKu19WxXNsZFNbbBE+le5
Q2R8sTbs56a3z9/CbYumh5WtKzqqO+hXkmvqHm+aRPqe9tS0if//////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////+sKm2lStjaTrsMV+j6+yCpYNBcVPEAYK2jE0JiC5aVGlq6q5f5CE0D
op356xb5f3q6jriIsSIyxlzv6w7GYAm5a6KgUseGAS3Fxg6Sz0nGYIE4+DtUpMyERFF1hROBLZLM
XK5pWB8/eVTjbYIHW3NE5WJBccsJa65wvHw5PD1+8vSmx3Z05hZW1fymQcxWebs257kzj+XveHKx
XipXer8eXgOrl8NZjJuWspW2UqRtJJqrVBI1M5wTiUEG5nGFpXvZIlCGBJho/yWSM0T5TwlR5nkR
FNYjUbkDuRn+ftwzdkMYuapcru+5UFPDO4dlzt9dEQWjheUj5eaGJka0WW9IwkVLykcPnDJOEUxM
7GLpQPnmSGTyYOL5XOTp4SojI29DuqwMyStH2FY1ZplKiOWHCrXDl5p1bAc3O1DTcepoFbkDaVJk
dHra3BVE+zDdpTuursu4N7NZ/r7hlAzqZeVP9rbXrzcUHDoCTeeJIyyReWup5KEvkgPRPcJzJSlg
mrs9TSsSmhh9n7hhVSd5zOHXGAtxjEv1Kaa7b5WpMJLQyWeZzuASa1EvcabcJqRQcqLQQISRBNi8
cYk1ctOT+OpwaqrIba40IKG8ho/PnHhlQupT9eRz1s9w4s2kWtni1pEtmXbLqMxIbLahc+/VqBXE
cQspLPLWklm5dcqzsdnfmt7xaRLQw3Uihg3/++RAAAAMtlRPa1pjbrMsCd1nKW2VKUs/rOUtsqMu
ZzWcpbbZFS6zOWyJJuyl84QYViqCIRBQOchlwAMES1R6chMxZ8jVveWPofmWKwXUstinp5utDlfm
EdAADMvGBRZGmLRWazn7z8R208EDypLN96J5pfVUfsNlUmCgnE5Qds0Oqunzw9kUeVD5jZcJdlJ4
obPSKNLwkp6Ff+f6XEnFJDUsyzEu2Yeq5iVRLsx21a5kruo485M2evdilrWttt2Xu9nptaazD0Pr
pTUhJY/sqT//////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
/////////////////2RUu1qdjaSbpiMAtytF9UEQibAelK6AKIR9QyVIswv08D6stUrEJJxUsDgi
QRyeuwHVv5zCjS0TvqBRTFb8hrbn8YYgmUX2PSweTceVzaPwkjgVKiw0aRMLr1LsSiRik6ywS00K
5KuZOshAHYCXEIDn1SdmZAMKAcColGYqniyWpp0QTD5jIJmmpqmHxJouQGoT1Zo7rTEmpbqybNIj
Mk68moTmjxKdZn2SvthXG92fuH1BtCntrk7ZG28WwlAwhFdAt8QIAelnj+F/m/T9TcRJRccNaSVT
S0GzBghqO8jFaKs2t77itOBDEtTYnLWP6x3MzeUvxvOhRYBFCzAKCeDaAKkoLEgoUODRwNCITg0P
NlFxOowGS6CDg+QGhC1ISyB4/OxRJuILISxmCfEbTbOFW5kzQrCKrLC90o8y1naaQppoFSh6pso2
F8pC01DForTlDE7WKBQrYcdAVdrCdutLkbSTsxMteXbwEgk9A9VkDuF/mnqndYOBfyX1kJw4CFyQ
rIr6OxOWXJA213+4xuCTQnSRgWLXv+rnEZu5J8Y7AGdUIxZVDBph5CSs0oSLKFhETLHx5o1B48k4
lQsMeYOBoK0yZoiJppiDY4IprYw5MPqH2cOtTa0qBMYoCrWU8lItkKmiWytQWyUo7HWaZPopVJVb
0l73oWKWrXfopwxmNSpqIzD/++RAAAAOJDzN6zpi7oln6b1nLF3UIXEzjOkturOppvWcpbaxFO62
uSJolSt0VhUAidjfCL4tCwll63ww9N5WSAkki4wwAaXQFgaCCq9JVGX3wpKKir2ehg0hBGTmBjBx
4dx12gltrK3Hz8BKmtaP/TOZMVNL/81tk/+zmact49qt5Cy9oE65qzl32kb0OMedLF/TZxys5XMg
whgrYN4EHpAD62px/8927X3vX+/TC+9fz///////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////////////////////////////////////////////////tZT1trUiaJ
V2ZGiC1g4Ai0Ftgz1pb9qiGgxgItQpUuZ6FtOW0gqClx4FjV2vc5S4Z3rqZhcI/cAwivj+v/a68b
S5cAKirXtvjFamKmkM7PWz732Zm5ivXLrPLmv3IL2a+j77R/G3lLGTn3taJZl7d8wZNpc5oPvQr9
FB25U7/3rz9iHvc/d7e/+VoF22y/pWf5sKJyNPo/isAsunlcdcMSYiXcUuYcTA054w4aTwCiJit8
1DVPXktDuvcRuBBI2EMWYu1V5WyoZ612frbgx5rdg4TmaXJjCPXnzjCAmliZte0Flb0grm1OKsRl
DqC25m7JFjjU0ZzNKBlyFHIgJZsfXqQVj5Ptdtmd5FLsbO28pi6T2aUKhaT43cE6hsq8f9qVR8Z7
Dxxvw7b7YynbbUpG0kp+DS4xe1mQVHHdDXDEgrSSaESbr6J5TSP7c7FJPiWr1yN8qCbmX9ffue2Z
IuAu0HA034f9XOVRKnoKWAmbUcZEBoWRisTxE+ridAQBgTOU1YLkA4mNqIiQVSN0fA5gLgINrB8f
iT4BDQHNE6ZxQ8IACkjJGiFBKmylIneoS5FEjiR2YR5fWUUPpwbIFjFad0nOIMUL6+FRgnBBOSWV
ETRhJxr4xKz/++RAAAANxFpOazhLbqnrKc1nDG3URVk7rOktul2mpzWcpbbVhPa2lyNpJvstRCBJ
csBipKqwHHbrJUl36UBW2vx41cL5VXdcVMBMoGWKatZ26Uv3hh77nPw+exP/SdpaPPLVLKoy5kz1
hcgLqIYjB9E2QoEKocwLChdc2fIyJlyqNguaJFxglWDVGofkB1SbbOzKNrokJth6REjWhM4bJIop
CEy07UyCMyd6NKTWs62ojSSjJaFFNOQYRwxNpd2v660/s1JdK8c0NsajA///////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////////////////////1gLt2pUjaSbbMlTpQkiMUhFVuCX6ehSlhUset+
Phl4UQ0Myw40OD4Rt/qClyZVR75qglx54UL73essb9emj1uestWoadYnWH6EyyKjp5WicORJUsBM
VGVJb9emd4qm6E6rPENI7K5fbGny46spuLqrniSzCbwI0y6OiiNIqUXTPHKn1jbaTX/eh95H9NvZ
HA1/tf1GsxhexRv23bRzdq8t3tlmrwJgoT8ferKl21TkbSTdh9jJVEASU5b0lBPchu8bCDVqDoLW
G5q9R8gOaDBIhDHLGGFAxl7c6kdjNjuOE3KjMO13xmmud5QW8bV29rUbmtdUPIRCytryFhcsQqIV
BSwYaFRuGEyzkskhonYc8hslVolJoRVajGjURSzu9eU8ULqpa5tZhJHq6VzWpNM1Uo2lsIx9bcZa
147srnCql31HbYhXsR4LljsVu1lO26lyNpJTtEBTS8iZaKpKefaSlbziwqzB0NiDGXQfzvuyz49+
Sy8vb2b7K4Z3+PIIyAj7jO7GsO40FvOXU1yglEDzV9ZUDkJDiLrkLC40S1MgJVmJCpuDiZEYSYtm
SPmWo2SparTC9mu5YmsUs/bnqkHLlVJObWJKXb2UGvC7Rfx8P4x9tvVymtFwaJjhQmKsAF+JVdL/
++RAAAAPfUTMezli6oTIGY9jKF1TTS03rOUtujSmZ3WcjbeXMUSpmIl/2tlp3nZKIQK4jEEOYWKZ
Y0xClOAtchevKQKRZy8iqo4OdyDkUlFSXbk/2/fzp3MNuQwBqbHetzeMdNToYhhEbTRzG3momrwM
F5TSJ49R9JLdparb/xt2per7CGsWLGfYhQrqrLOi2N9SctWfrHiy8GZF985te2o2KYq4v0XohK/C
Th8Sq9G/2v1p0oq3f5n/////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
///////////////////////8sYItTUPJ9dZLH3miohB5bosZA5C9DuBgVWqmDAxkBjKnDS1SIyod
zqigLDDmP9321t83UMkgMUy5//vlo5ZIKwDBEMiplrWF2ZY7W/F1/lby4Q8bYoKikUp2IKDTmMKG
WcwiiCcU5OyWkMvxVyo4EkqvcUpKOm1MOcKmIb/e9+xkhKe/dkBlttLkbSKhm+9KAdUIkGpSHmR3
gMCclqjAWSNdkdKpUv9Aw9RkDIahqzAl2XRn/+zUEwQxOH90uVmWWbU7Uh+PzTFPvkGdklDLBtU6
Fg1MNPQHY8qZF3pskIqfDGnry0lcgyApRRG+iKrDyNXD9hYq66RIkDGoytEHWZXkvTVqrN3FchNe
X/jHd7/IBsLbuUV3oyd79P/lmJroXdtapI2knKel5EBKYheqBB+BOmHCASH4pLU6Vqu4y1bSZwOA
A4yiE9cxouWsf58VeIDmAod18aXOzLKt+zqvvKDt2wQgjAVIODrCnAnGuyjAY4UOrGWCFm4sKyCT
CjqBowNhzuKQCcjjBEJ3BmIoIS9uZWOROFH2dtaY5HsNFpTCrEEMug6nfZXn8/r/++RAAAAP/EzN
azlLbrYI6V9nJm1NnGcx7OcpKeWb5b2ctW2xhS22KSJklU08rwLglzESywENguQ9RhhIVqgbMWZV
8vtSyCnjWMNwpQt6/PfvU1rDlZRwQqHeOKiLWkNHKHCjVaV9yvYO01ulvExw3IMoD6QqPm5fELMP
KXqukJ2Jol2As0URkqGZlCgWi5r5tw1ndT24uuE1fssqMqj9yOQry9Py/meMfdzjFKYVasXsWle/
UuLv82b/////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////94QUaIh3etkbbjVOhgvdBAmMFajUDLQNyGghYMiIlCCq
ayyWIS191KjubfJ7Zbap5qHreGM0qkQqHe2QEO9O2q0SlVrPPvN00bxxo5OCMLitSJTxuM1HfYc6
1dLZJMUmbL5kV8vEdmEppxNs839vXqf6rH2PDbpzpbktikoMTxJUP3M1p/7y/l/dr///////////
///////////////////////////////////////////////5hRNZqqi362SCXMwLUpfoB0ahmoyz
7UfQvWc0VjwcOtJNdNcuWwUeIOEYeFh+zP3+Y2c/9YJSo0qAhPWG9739Nn3fcXeDiHrbPFKOeXUo
3UhjCBDkaSMdUP5xOH/P/eebdXx63redbjg41gx7MQgG8vEvJrI2xPOABATBHR/C4AjEAa7rtfEh
0rgoCsMg/m//YnFEiDlmdWL3Z/v8nd60m0oobGQAEeutcyNz5m8eSaSDosy7prRNDzLeyZm04paa
aVF1KRQZtOgs4plufSWpSClpmbPOX55tTvnHet15jWw41wjebWj/++RAAAAP+UjM+zozao2JyT1n
Jm0QaUcr7OTNojAn5X2cmbSZYTipqYn/2tt22ASCEQIiBT0FSgW0Dm4yq0ssh6/zIpdLXKeONAEM
cRqPCnkjG+Zbx5h7Y2RmvQqVSDKrSU9nfLGNvPcJx8pIvcCjzSnUdGg5ZNj3zaoaQVsXq7hLlzVw
fe30GLQqDEonb2z/3bMxtlrmaY/NWzM/m9nDfAUm2maUuEH+1/p3/bc3////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////2oGf7UuRtJLckRHR3RBLyNLNOQFPxUoFYIje7a6mROm3KfwUGNqtRmMQ
53Xf5zXu2xs6aVbL3bPLd38bG+18+d4KJSdyUyQrnRYOfsPTWsoJiUnvfcLw9FPYnVvhCDyFQy/e
7tH62zMR08rvPg+rHGPF+b7yb3ifHezoEhNxwJLEqnnMclf/V///////+yoINEQrKWyNt/HkPVBV
NR4siLEyks6EDAqOpEL5ZfCWRstiygrGDHqklDfr57qzv3vvKHnQphIP7lrmXO1KKl22/OG1hsIq
LQ5bDH1Iq+9XTyyCbrt6d5pbGDvtnTuX9l3R3xD1JVY8blMmcdyqNzK/ivrfPT99mr37O43bUwy/
mXfUyoJvERDK2yNt8tF9VqstDi0JZSyTByhNFAWgEYfEXST/ZTDylL6GX8nU4MXv5516L7O39YGd
yjk2Pn8qmEu33WNmu/dnptaCoIw5mmwETaR1cvdpNz4TL9llSnOplCEzk3JfZqLR20WRMZ2NMSm2
3KZNKsbS8ypyM++PS21/nt/3dTPNnHnrFuauqpL/++RAAAAP+SBIaznKQqgGyT1nL1sPrQUlrOUL
qdyWZb2cvW1xg22tySNtsb2oGDjBgBAIKHgNNCpHEu6p2vCCk1pfDUUkfGCgmtgN3esvx3cldA8Q
EJPW9BNGe4ZY8u5d53LB/Oa3hl3HlbDDUzNwQcqGyWDr6qxa5sBY+TTJO/5wWTrRbP7K2+2v+//z
Pv//////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////3su/b12RtEjd1MctYo0gqKBG/CXCUJDG1vssbkjc7eENWpQ7Bmjpex3eu73hlXuPs8p5
lgHSlnkhVgS23rPiwtYvS162fYgeDqtNwIvxrdYOKPrT/XzrMLUG9s41PSLFxfVM+sSGGha1Bndr
IofcuL1OX1//////////////////////////////////////////////////////////////////
////2orXaVWRokqvNCQjVX+JQwZWJXDwCYY4CXgldLYdFrldkjOkpDOkU/KrE3Sc7rPDCVKqnoUC
A3apNUMvrUlINHoUA2ZktT4YyD5U84weq3KyPEsnLvvu8xXMco1TVX33b2fBm12jNCol2jRIz3Ix
Y8Zq9V3d3IB+/9uyvvvHdRR4eIa/axti3SNWLcsIIASwWD+mCInoIWxNDldetDl5vXiegs41J2pb
Xw1/7vWVUEbT6LADJpP8Q47dEm1B3iEnYucZmnjbdZj3izx5ryy73XMeHSFnP3fcuc4mkhTBPq+N
3tBxcT/NrUcraFW3Z39+1vfx/rj/++RAAAAP+kdJ6zlLapGoyU9nKG1QWP0nrOWLqiCfZLWcpXXS
G/73KWNtJU8kQqDh4KEA5VVOUFHQuuXmQmigaIEqqvY1R5GlDoBl0rPq2Z+Ys2p3LvrLfo8SgiKg
sUt6h1TSiZjFu3XeanqyYWTk/F5wI4O+3qGUooOkweQ0+pQluH7gmlurGpsErAmQQZJEBBsyitsT
wkm14ZOUdlGc5ZXhC7plKMZacWAHwp+ItP/2X3d2u/t6o///////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////2dxV
nd4Zy1xpOnpFXBC6D6A0qUkU6KK008Q4leaNkZelzYCgV6FDjCpGk47Lc9Waad1b2tNYYyfCtGHr
GNnPdqtZpM87sDV66IcTsYe5gdpXL6t5nA4UFWtGUi8LUjiBFlFMOFUOFBhooKCjjRiyKcGSd1Tt
O8zUJ9JT2bTOtmwYfw9pjS3cmX333N+29f////98Mu2ldsbSKz2OBIcnLLOkNJjlHmWmqWtUYo19
SyfgF3L8dacYUkitX8bFDRYZYdbRnJmcprr1t1d47pDqp1fTEYPNxZaj23ffrRyz/vTa1uipHdn9
pW2f00vfWcYvLX9/Vve7y6cez+nNY7pvXpfeeCD6JX9Yb+X/KY6+17OLe1l1NLQtdbU5G0Sr+l7k
JSAtEQllLwCyb8hQEaBjVW1KYiyC9AdGI6sJFblNiZnd6y97JCY/Iss4usd/dwLMkS8EIs3cUlnS
m22+KiDUeNXJYiphAfXVnGC+w9wUXTgh6k8Oag+Mo7Xki9NIJwTq0sz73WvDxA3yDw3ATWxreRFx
mybTs3f0qiW5+5T/++RAAAAP+TbKezma2JyHaT1jJl0PRN8fjGpLQhkh4/WdIXFoMEdnZ1tsbSQ3
fGghkNaAQOnqLiIOtuGEMpjdmvPN3iNilpjrbVZQ3v1/d44TxKMMCi24IwEONklGxmo3UmgmsvqR
UgpVnRzjrQW1kWqQVSVs6me7VItdNBlugi9TImyDEcJHloCUydUUYlJ5LXlboVV/////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////3wLbX2SRtIq/bTFQ
PcQO+k+U9QNi75XWt3o7BTcZTuziBb2rVbPMMb9fG5PJPDg5malDMqt6zyz0Pjc20jPEVVRWRyrL
w2PmS0ZWHFFsrWff3qsrd2PlQi1MhK6RlHOxxpwOCxBAoSCps8EEXx6ft0urWov/////////////
/////////////////////////////////////////GwZZY7/+qo2ElAs9AUAQlSRmyiTMkQnGS4e
1g9LC5fCHwQTGmDoH5fnYv/nrDCFRc3kAC7l5nNUC6fZZuggmUEThcSWcWbujLk+ZLRdOgkikpBZ
83TNUFJq2OKZSSLG66KnQXTbN1CjE3Gt4nFQ+KtT6GBw4U9feqqqRmWu2FuNttVHpFRHcLACFZAY
bsJECmuW2gdYjysTuz1+Qwwj0ZYkknKqtuWT9JX1+DxT5koRELi17WPKs8juluKEkA0FiwkFRHdV
DiGiSR5a00ttI89xFHQ4+XxCuRjSOudUu9XM6F4i4ru+puripb3gtzs7g5WpVlYwYYQ2Y1V337/D
7/z/++RAAAAP/DtJaxky6t0kCQ1nFEhMSHcnrOaJIXMLZDWMZSC5lbbaKuJElcmUbRYD8hBAa4+s
H9sdTRUmz+bdtpdM8cWfVCQdMCZ2VJzXd583UYyloc96CaJya/LZVLqO8aK4nvjhJG7PmDV5deMz
s1fX95LTq6/jMxLa7uUk1Z8u7be81y26iG6VlYfASvamqe4ljfpXrOytv3rn8/nP////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////+Vhyy1qtttt41XNEQEOhhhcIhkJ3
0YR5rL3FdF37VuV0cpVIcQ0c9xqaNlmBTFkAZ1iBY0QFBM1Jo+VlrWpJFbMqit03qRP5tKa4cFGo
ZJxmlFX94UGSTl2ics6FWlCZCIXktfl4j1P7N1frt47tvXHffn//////////////////////////
////////////////////////////////////////////////////////////////////////////
///////////////////////////////////////+9J331dkSJIxetrwYEmOIxQKQdqZdJ6S2apl2
u82kGxmOu667IjEpc/ls46R5necIuBolwfKTzqdAzMmapJIrpILRQTNKRYaiUi16UVgmeY6IhjLH
kWKS9rSbDT3tN3yXKdUtD1lrUbbbQxgtpQ89FNJ0Q2PEy1SgIGOnU4tuZn5NdiMNwUbmsf3f1nlz
nc8rkGmxQiPLuayw5f44sbDhIInAEMUaqMidmJSjQGeY1DHMQw8kVUZfOieuaab5L0D/++RAAAAP
+y/LezmC2rgmCU9nLVtOXPkfjOTLgcYb5PWcwWx4UDeHiGe1tbbylKKAjCCoYdrIQ0ZC/YQCx1dy
gUHX79Vsr8wOSRPPHbWv53PWW90pwwgFhaMGeXE6zOmmXGRZaRqta6ClXZI1LiJYJs3QQQQM1pIu
gibKMDE+pTnT7/UknOHrvvLKRD2zz4DJ8mef4Zuk/3D+cdQz////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////7OwFDuzqrI2klWiKlBe8RknQCOBB86UfHjCBoCda
ca/Lo/Bsh4KpS6U2v1y1nrLeErOF0ANBGMmZRIJZm61qZbLUa+pW6kkUGSTdkFU1pJpqZTqWm1SZ
9zFmEK54cmxXDEk6+auSk+7vP/781/Pf5n2vz///////////////////////////////////////
//////////////////////////////////////////////////////dRUklb//1y6g8ChBCGnEI5
xk4mFZeiIqGw9MxFHUlkqd7htxy+tKcu/N2fxzmG3NCwwA6XLHuUkvxV285tek9dU8nkeNkZNQtF
2iFfUOheRT+He0DPZ/1ZK4ami7fWZWS+ayWLWSgigISWS1uItuS2hv07Qzbb1txtEqpSt+KAIc04
xGOeozuuONErhh2UNghyQUk092Bkou7as6392z2zm0RpZwRAFpr0iw6F3o9JA3RWeRWmi1B0TyLq
mq3sVboOydRktaVJM8gjTSuk7LcwUdTaInUkXDUUHUEFu3JlW29l3E7/++RAAAAP+zZJaxmS2MWH
aRxnI11L+McdrOWrSd0cJPWcvWy2F3bayNtEk5VkzAgCuCA5YufkhhVvotrNYk15s8Vl8PU7aNbV
YvadwwwyrbuW6SHl8HeOBMjc8i6KZ5JNLWs3dBFLWlRoqKx1knSc2RpmBkmx9FbpLXetbpLWgapL
rWp1JHhGkMh48eAoup5JYGbkxATINFEFnWfV////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////8sDuls/6UOVlmIKQ4ShksIYSXFbO+aBJvmdMXxt3/fx/3Jca9hhr
LuOs6SBkwDFwHkpdzmef3jdjYPRWi/DhqRAhVrHKyngo6tXMU9p53a6CZTe5yDR9kPQEpyW/GwVt
fF3+tP//////////////////////////////////////////////////////////////////////
///////////////////////////////////////////////////////////+4gm5Io0kkgOwUuYg
CHggsCYkZrIIxsKMAxbr96kT/OrHLUOMMQKdSn3jvvPv2o+8ZfwK9gpA4UkTqabJu1loKqe6tq7K
V09TrpJ7oOkpT991Knn8IE1AGsed7u3S+/uV8Mu21dkbRK3NLwc1V6AkLNnUIxJhAACXDG6ePZRm
appDKFHIpT8q3c7OffuwG9hqzgVDJZosO7fvNpvWDEtbG/unvm+fqlMa8feKbvW165w83GtjH+9/
7geI6380xJNf4pWCXDpRrRddM+VYty+9ph3Qipjr6db/++RAAAAP+xvJ61nKSrgHiW9nJl1NjMcl
rOWrad+b5TWcvWzdmXbe2yNkkSqosAgqm2jOsIcwqJKFyhwdpqj0U9+Txj4m1gZvl8Tl+8Ktu9rC
0jwAhgnUHQtOlPcblLa7hnj+PNdue8eHPSdmMgLStF80YH48jzfycer+9HP5vr72+oh+su+47/97
9///////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////7ugI8PEPLtbG5LsEdk6WxoEYgBwRoyKiwbJ1bIxE4hKsLjhuwSp9jdu7jQxed1h2
MNeD4QcjD1L+7lnKhi0eaiyyp3npplV3VppaOUlGqhZ5xM3ScXAX9tcPDYlVmKozZRTVy7fDp3yZ
27k0kMJKSGxAjYhNfWx6rg7v8z/23O/9+1//////////////////////////////////////////
//////////////////////////////MzLdtXG0iSLHqnUbLmrADBhS0UEMHBwScc3RTEZhUDxCeb
IKYTktmrWVW3vXait0pO3oADxBSdzdE5rTTWtadN17sya2W61VoKuugylpMmg93szUFpnE0cPj+2
Kt1PE1KyZu/71Ef812sP1/N6Zfv87I4klhVX2+yDKJhAQC21QtfHinOiMhh7KTz0Ypn8KsEHTtB2
mq26+Wen+hB31AJ002MOdYX+b7rmDn33r03rOYNc+HjOdfVs0rEpm1IbyN923Ws31LuS+c6znF8a
vJkKvCw9wAJkBO5rjbRt7jhJWSIWV0D/++RAAAAP+RPJazjJywukuV9nNEsJUFUjrOMnIRmKJHWX
5OCame26KNpEkfxqjQ2xloQUOL1IDnHFBpgaootT3LT+0WRr3slrWufrWW8twW0s1uWovbajkEUk
vEhy1IFo8CwCSIrgX+us/esvewq2PE3HwtbBXf/PG79fg3yn8/g3/3h/////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
rDikOzwz1kaSH8iBUDLLtMLVhrzBn/AgKNEWpI3Y7qHZb5q3slns//LC0t0SVFdAxy0N8FtKyK0D
iKRxr2TQfZS2fWtBTqUyCzFEoFQ0UWNutaw7WoDKeInl0OP8jn2CKxJr////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
/////////////////////////////////////////////////////nxVtuiiRIAHaQhlMdlFx5yq
ydKZEN5wuOMS1/K9WZms4w9BvAL/is9zncMsf1KVPgyxGWFWcrGInQ+6oiXXdGHKqXPmBPGUTt9a
JaZpbnK22wB9RP1Ksuw1QgvBw4CG5gP42pnW4zbTKgSRsDN/Vv8/9d3zUAsWBGxZWBrNoIjRJ0qT
rOquMKvMvhhKlLJIb1j/++RAAAAP+xZJ6zjJyRaCWP1l+TkIcEsprOMnIQoK5TWX5OS7B7XeSxpE
gb6muXZChyfAw2HtNPfsiIwSHWiRe5e1IYCdo61EsN8//3zvcLa6DDxLVVcua5hfE5E28MkFKpGQ
+h6HtOOxqx8lNotyLZytzDVdP///////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////7rDskiiJAAAx
6nWiQFgmlACk0QiwnWBEC5RqIV7+C2RV0cwlU1b9f/753OYX2xQ4c05gkpD7Df5qX8XKdEN/////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////fS99/dY2wQPyQmpvsiRa
KjILYZrwWSkivbU1MSzOHpBKTUpffVv/1/c8rdIXrFGVchUIir6ySqlO2oO2TantXsL//XfhPtvd
Y2wAPydUhBUyBwbRyuAVDcG6bpxSyvJtPmiCaCbv5Z973P8799uLTzSrTVy3h+ronaskqq5qmodY
osrWyxL/++RAAAAP+hNJay/JyRbiWNxh+TgHtE8frL6HAR+KJHWX0OCaia3ZyJIAAfXU3IAR0Vf6
tgDNBOIcB7Mp62wGvF1YtlkQ2Ptnvv/r92MbbPhDYs/ZkGvP/eAFb2o/////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////3EHGnFUqgWptqYiKQDXmCOGL
oGtOArhhNsFTR/Hoq0gCaIAt45a/Du+cpmeAW5V5oHkoC4ZaXxeTQ7duWnc+jlq0f///////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////uwqySqNJIADK6mYIE2gioBhSHOSAJDKA
Yw0zhc39nFhgrtDwDVJBT9/ssU9wMGdFLFVNxZqXDmaP9dXsCaJoJbLXI222Bli2qTshIAEJhXaA
HDWKN+jWaXNXuV2nwmXJlK6XdBY1x9gYNiLmKp9nBVho2EKpx1R59pJr2biZUm5TbEf/r0D/++RA
AAAP+RNI6zjJyPbiiLll+TgJjFMnrL8nIWaLI7WcZOCbB6y5xhEAAaxLxq3FsGpJ/A9MWTQBcKm0
3F9Y26laxTGApA32v/9fjjnBNEdjyg98IQL9VjRWz0//////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////nj06wAAf4jDXMpojMjOJrgIqGEFNBTq9ybH0
C01gYozbO1+OsuY83VqnA0iHPXqzgZtjY55FtwUI006XPrfxVj9Bj///////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
/////////////////////////////////////////////////////////////////7sJ/rpa2kSB
dxoXQV+YTBCeElEjDTUoDgOI5DvYUe672ZHOphjz/5+GeqqqB2mlwrPb2YfCL6GsA4o1UYaigHiZ
ssc5uJMpufat1OKKQSRpqNJJIjeMAusuoRDDk4BCQSjR2WM0ZdYjOMXvfjxi8s1jzDXP1nUjrDBP
4IK5le33KwTrCIWSDwq9jUuAAjfCtAMWrNpWCLZxxARwu9Em9jRAQleyp2n/++RAAAAP+RLJ6zjJ
yRviWSxnGTlIaE8r7OKHIPWJ5HGcUOS/GbXa2NpEkY5q2pyM5CARG2cBicDjCyERblp+rd/V6NQC
8L/83h/1sd3LfBCCb0qzTl72nxe1tS7m+t7FPL7hyqlpT2J2pqaRXkbPv0f/////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////z4zWXX/pU/r6hYZTAu6IRQHAPEfZQBq2q89vvOWpSqrDeN3D
epVv9djjpmha1Z3X3vXFfPd0TPbNyhir6VvhDQf/9/LVFeS3lN3/Gb7/j7fb5eymv/fD9fr/////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////////9XYUh2d1tkbSA14wArG4JbltQfCrDKAcZmMUme3OdmqGUhbYyS
foum0jw64GFWDOmzFhYix3cX1P6q0UpTS7yvoilapoHpLX9KAa6loqJ+QoCuQBqqelAk5reGedB+
FahiIRAHEn6N1KL5HgGshWpPIvPkWOTUteyjVYh9iWk/lVD/++RAAAAP+xNG4zhpwVMCeNxl7TkE
kEkXLD5myJMJIuWHzNhSNxpM8gAHdSQMCTBRhMUo8WQKRxy0ya8M01Nq9h+5aBDl232sLoGkegbx
RPLdrDP/////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////5kLjSYkAAO+9SYSZKfCww22BuL+HESdhZrXmvnL0B3kr/aiPoVEBlAqjVIWj
sl//////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////5dyqQAAH6j0ibsIQD+jq4M1gP+zhi+ItVubFwl2V/kAFygCRSl/KpAAAf+cDM4EI
g34jYJCWI53Cl7010XPjwSVX15ACGgYOo1D/++RAAAAP+hNFyy1pwVYCaMll8jgEiE0ZbL2nIIoJ
o2WVyOAtlCIAAD9SR4k9mPCBETLAAvDwQK2MmWruAbRov9scQlgJ8UH/////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////z+1Y0AAP+ULyWCfoyjzpHAjJVnV9L/evj7DVx5f/IEOYBXi0+v//////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////w2oyShAH+/T8UiUBLeEPAeBSjhZL/OvqmsAwr/2j6MYBrjaql++GNQAD/k9i4oSKrh6Q6ByD
JMXa/+KxQq/62kaUAQyVf43/++RAAAAP/BNGSy2RwWBiaMhlUjkDvEsXjB2nAHkJYzGDtOB59SJA
AD9xSUROiBB5SSANVQ7RgV7L8Rgf/9EgARozf///////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////9u9WIA7u
k9w2gGBGPiAUTQuQLbWrsLQ6/3VkwDTi+l//////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////4ShIAQgAAP+VVZ5uhneKvDcSvW14K+yv9yIaAAnMgnEiChIAAf9BKadowXCD8hMw2NNX7o
I3f/eaAC2Pb/++RAAAAP/BLG4yVRwWRiWMxk6jgDhEsbh6jnAG8JIzEjtNkNRpEISAAH/HqaSbV8
ZkACB4VRzL+BY//nHgkW////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////8IxIgEQAAH/WtZbBqR4C
BIUNJ0/ix/+eAFLf////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
///////////////////////////////////////////////////////////////////////////+
VI2AUJAAD/LgQI6giAHUFIsBaHf3w23/ZhwRjQXEgCRAAAa2GOHOARAHciQWDxd/VN2/9ZcBwCz/
++RAAAAP+RLG4yc5wWwiWMhkpzgDGEsdiRznAF6JY7EhHOApxogoSAAH7rZR6NMfK5wWs6J/cHL/
+iiUd///////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////rcgpgH77qammbB6wAlp/nI6/6wLkv///
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
/////////////////////////////////////////////////////////////////////////8KV
tAISAAGek+M6J/AMgJi5pFf8Lf/RANYJ1sAISAAGeYvlEMvgeMKHGG/49/+4ArD/++RAAAAP+RJF
wgdRsXwCSLhMpzYB3EkYgoTm4EcJI2zQnNwXkBIA01lk6IzAbQdCw7/xVb/8JX//////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////i8gBAGms6mgAfEDCg8//N/+sBX//////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////+CUSCCMrRUgAKXr5T/+C0IxIAEQBoo2A3BxjGJ/9P/4CT/++RAAAAP+hJGIQIpuXsCSMQ0
JTcCSEkbZ4Sm4D0JI1DQiNwFJAAEfNlUDrhX/+f/6wG/////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////wUyAABu5kkM4A3Df///6BL//////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
/////////////////////////////////////////////////////////////////////8JREAEQ
B/Wu5BHwPY1X/b/9ABBURABHacAa4Sww1/1//hT/++RAAAAP/ARFoAN4EX9giMQAOAMB0BUWgOBC
QDkCo1AMGEwAskAAXocP0BwPhj1flv//////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////8FQIAAGYRqqhLIY9X///////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
///////////////////////////////////////////////////////////////+AmgAAO6tPDJO
gQIZ6f0AKNAAjdduA3UIgO+X/KD/++RAAAAP+wRGWAF4EYNiSNtAIjYBmBUYgLzCQDCCo1AMCEwA
woAAQBmYfQKkwHf/g3//////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////4ChQ
AIgD1ohDB++J/9v/4f//////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
/////////////////////////////////////////////////////////BLQAAGSpkjRNh2//oBU
RAAGsVghYw//6ED/++RAAAAP+QRFoAF4EYrgiOgADwIBNBMWgCQCYCECYxAEhE0AMAAAXqYHW/6P
y3//////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////gaABAFy1//lv////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////////////////////////////////////8AoAAAVAQgGR9ABRIAA8Do
0aj/++RAAAAP+QBGIAAACZygCMQAAAEAAAEuAAAAIAAAJcAAAAQAEAAAdf//////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////gAgAADo/////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////////////////////////////////////////////////z/++RAAAAP
/ABLgAAACZyACXAAAAEAAAEuAAAAIAAAJcAAAAT/////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
////////////////////////////////////////////////////////////////////////////
//////////////////////////////////////////////////////9UQUcAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAyMDI1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==
`;

let customSound = new Audio(customSoundString);

// D's own UI (menu switch buttons, crown animation, login window extras). Always loaded. Its colours
// come from the --fm-* palette variables, so it looks the same whether or not the theme override is on.
const dUiCss = `
/* Always on (also with the mod's theme off): the welcome screen shows "flockmoD" and the version in the mod's orange. */
/* the version sits just after the "flockmoD" wordmark below (20px padding + ~180px of 38.4px bold Rubik) */
.blockwelcome:before {
    content: "v${MOD_VERSION}";
    position: absolute;
    left: 208px;
    top: 49px;
    line-height: 1;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--fm-brand);
    pointer-events: none;
    /* 13.5.12 paints a full-screen radial glow on this pseudo-element (inset: 0); moved to the label it
       showed as a hard-edged gradient box. The label keeps only its text. */
    right: auto !important;
    bottom: auto !important;
    width: auto !important;
    height: auto !important;
    background: none !important;
}
/* The wordmark itself is a real element (.fmdWelcome, added by flockmoDWordmark below) so only the D is
   orange; FM 13.5.7+ draws a grey "FlockMod" via an SVG mask on this pseudo-element, which stays hidden. */
.blockwelcome:after {
    content: none !important;
    display: none !important;
}
/* troll rows and the mirror guest row: always on, whatever the theme override says */
/* flex column so flagged rows can jump to the top with order, without touching FlockMod's row order */
tbody#userlist {
    display: flex;
    flex-direction: column;
}
#userlist > tr.someoneelse.troll:not(.flock-mirror-guest) {
    order: -1;
    font-size: 1.2em;
    font-weight: bold;
    animation: troll-glow 0.5s infinite alternate;
}

#userlist > tr.flock-mirror-guest {
    opacity: .55;
    order: 0;
    animation: none;
}
.flock-mirror-guest-tag {
    margin-left: 6px;
    font-size: .75em;
    font-style: italic;
    opacity: .8;
}

@keyframes troll-glow {
    from { background-color: ${SEMANTIC_COLOURS.alertRed}}
    to   { background-color: ${SEMANTIC_COLOURS.alertYellow}}
}

/* switch between the Zexium menu and the D menu, pinned to the bottom of each sidebar */
.dialog[name="mods"] .sidebar,
.dialog[name="modD"] .sidebar{
    display: flex !important;
    flex-direction: column;
}
.dMenuSwitch{
    margin-top: auto;
    display: block;
    width: 100%;
    padding: 8px 10px;
    border: none;
    border-radius: 4px;
    background-color: var(--fm-brand);
    color: var(--fm-on-brand);
    font-size: 13px;
    font-weight: normal;
    text-align: left;
    cursor: pointer;
}
/* Zexium's "D mod settings" button: crown on top, label on one line under it */
.dMenuSwitch[name="openDMenu"]{
    text-align: center;
    white-space: nowrap;
    font-size: 12px;
    padding: 8px 4px;
}
.dMenuSwitch[name="openDMenu"] i{
    display: block;
    margin-bottom: 4px;
    font-size: 16px;
}
.dMenuSwitch:hover{
    filter: brightness(1.15);
}

/* crown (D mod settings) button: bob + glow, and a hint bubble */
@keyframes dCrownBob{
    0%, 100%{ transform: translateY(0) rotate(0deg); filter: drop-shadow(0 0 0 rgba(var(--fm-brand-rgb), 0)); }
    25%{ transform: translateY(-3px) rotate(-8deg); }
    50%{ transform: translateY(0) rotate(0deg); filter: drop-shadow(0 0 6px rgba(var(--fm-brand-rgb), 0.9)); }
    75%{ transform: translateY(-2px) rotate(8deg); }
}
@keyframes dCrownWiggle{
    0%{ transform: rotate(0deg) scale(1); }
    10%{ transform: rotate(-18deg) scale(1.15); }
    25%{ transform: rotate(16deg) scale(1.15); }
    40%{ transform: rotate(-12deg) scale(1.1); }
    55%{ transform: rotate(9deg) scale(1.05); }
    70%{ transform: rotate(-5deg); }
    85%{ transform: rotate(3deg); }
    100%{ transform: rotate(0deg) scale(1); }
}
.dCrownWiggle{
    display: inline-block;
    transform-origin: 50% 80%;
    animation: dCrownWiggle 0.9s ease-in-out !important;
}
.dCrownAnimate{
    display: inline-block;
    animation: dCrownBob 1.6s ease-in-out 3; /* about 5 seconds, then it stops */
}
.dCrownHint{
    position: absolute;
    top: calc(100% + 8px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 100000;
    white-space: nowrap;
    padding: 6px 10px;
    border-radius: 6px;
    background-color: var(--fm-accent);
    color: var(--fm-on-accent);
    font-size: 0.8rem;
    font-weight: 600;
    box-shadow: 0 4px 12px rgba(var(--fm-black-rgb), 0.4);
    pointer-events: none;
    animation: dCrownHintIn 0.35s ease-out;
    transition: opacity 0.6s ease;
}
.dCrownHint::before{
    content: "";
    position: absolute;
    bottom: 100%;
    left: 50%;
    transform: translateX(-50%);
    border: 6px solid transparent;
    border-bottom-color: var(--fm-accent);
}
.dCrownHint.dCrownHintOut{
    opacity: 0;
}
@keyframes dCrownHintIn{
    from{ opacity: 0; transform: translate(-50%, -4px); }
    to{ opacity: 1; transform: translate(-50%, 0); }
}

/* login window: rank legend and theme hint */
.dRankLegend{
    pointer-events: auto;
    position: fixed;
    z-index: 100000;
    width: 150px;
    padding: 10px 12px;
    border-radius: 6px;
    background-color: var(--fm-panel);
    border: 1px solid var(--fm-panel-border);
    box-shadow: 0 4px 12px rgba(var(--fm-black-rgb), 0.35);
    font-size: 0.8rem;
}
.dRankLegendTitle{
    font-size: 0.75rem;
    color: var(--fm-muted);
    margin-bottom: 6px;
}
.dRankItem{
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 0;
}
.dRankSwatch{
    flex: 0 0 10px;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background-color: currentColor;
}
.dRankItem.dRankUU{ color: var(--fm-rank-UU); }
.dRankItem.dRankRU{ color: var(--fm-emph); }
.dRankItem.dRankTU{ color: var(--fm-rank-TU); }
.dRankItem.dRankRM{ color: var(--fm-rank-RM); }
.dRankItem.dRankFM{ color: var(--fm-rank-FM); }
.dRankItem.dRankLM{ color: var(--fm-rank-LM); }
.dRankItem.dRankRO{ color: var(--fm-rank-RO); }
.dRankItem.dRankGM{ color: var(--fm-rank-GM); }
.dThemeHint{
    pointer-events: auto;
    position: fixed;
    z-index: 100000;
    width: 220px;
    padding: 10px 28px 10px 12px;
    border-radius: 6px;
    background-color: var(--fm-panel);
    border: 1px solid var(--fm-accent);
    color: var(--fm-text);
    font-size: 0.8rem;
    box-shadow: 0 4px 12px rgba(var(--fm-black-rgb), 0.35);
}
.dThemeHint a{
    cursor: pointer !important;
    color: var(--fm-accent);
    text-decoration: underline;
}
.dThemeHintClose{
    position: absolute;
    top: 2px;
    right: 6px;
    border: none;
    background: none;
    color: var(--fm-muted);
    font-size: 1rem;
    line-height: 1;
    cursor: pointer !important;
}
.dThemeHintClose:hover{
    color: var(--fm-emph);
}
`;
// the --fm-* palette variables, from the saved palette (settings update them on preview and apply)
try { const ls = loadSettings(); applyPaletteVars(ls.palette, ls.customDefaultStyles !== false); } catch (e) { console.error("Palette variables:", e); }
(function injectDUiCss() {
    const style = document.createElement("style");
    style.id = "dUiCss";
    style.textContent = dUiCss;
    (document.head || document.documentElement).appendChild(style);
})();

// flockmoD wordmark: FM 13.5.7 draws the brand as an SVG ("Flock" + a grey "Mod" path), so the
// "D" can't be recolored in place. Swap each wordmark SVG for text with an orange capital D.
(function flockmoDWordmark() {
    const style = document.createElement("style");
    style.textContent = `
        .fmdWordmark { font-weight: 800; letter-spacing: -0.02em; line-height: 1; white-space: nowrap; }
        .navbar-brand .fmdWordmark { font-size: 1.25rem; vertical-align: -0.05em; }
        .fmdWordmark.splash { display: block; text-align: center; font-size: 4rem; }
        .fmdWordmark .fmdMo { color: var(--fm-wordmark); }
        .fmdWordmark .fmdD { color: var(--fm-brand); }
        .fmdWordmark.fmdWelcome { display: block; position: relative; z-index: 2; padding: 20px; font-size: 300%;
            font-weight: 700; letter-spacing: normal; line-height: normal; color: var(--fm-text); pointer-events: none; }
    `;
    (document.head || document.documentElement).appendChild(style);

    const replace = () => {
        document.querySelectorAll("svg.brandWordmark, svg.splashWordmark").forEach((svg) => {
            const span = document.createElement("span");
            span.className = "fmdWordmark" + (svg.classList.contains("splashWordmark") ? " splash" : "");
            span.setAttribute("aria-label", "flockmoD");
            span.innerHTML = 'flock<span class="fmdMo">mo</span><span class="fmdD">D</span>';
            svg.replaceWith(span);
        });
        // the welcome screen's "flockmoD" (the version label sits just after it, .blockwelcome:before)
        document.querySelectorAll(".blockwelcome").forEach((welcome) => {
            if (welcome.querySelector(":scope > .fmdWelcome")) return;
            const span = document.createElement("span");
            span.className = "fmdWordmark fmdWelcome";
            span.setAttribute("aria-label", "flockmoD");
            span.innerHTML = 'flock<span class="fmdMo">mo</span><span class="fmdD">D</span>';
            welcome.append(span);
        });
    };
    replace();
    new MutationObserver(replace).observe(document.documentElement, { childList: true, subtree: true });
})();
