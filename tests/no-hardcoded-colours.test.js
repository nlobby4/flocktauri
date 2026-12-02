// Fails if a literal colour (#hex, rgb()/rgba()/hsl()/hsla() with numbers, or a CSS colour name)
// appears in the extension's own CSS/JS outside the one allowlisted block per file.
// Colours must come from the palette (theme tokens, --bs-* / --fm-* variables, color-mix()).
// The allowlisted blocks sit between "colour-literals-allowed: begin" and "colour-literals-allowed: end"
// comments; EXPECTED_BLOCKS below says which files may have one. extension/flockmod.js (FlockMod's
// own bundle) and the generated _metadata folder are not scanned.
// Run: node tests/no-hardcoded-colours.test.js [extension dir]  (exits 1 on failure)
const fs = require("fs");
const path = require("path");

const ext = process.argv[2] || path.join(__dirname, "../extension");
const SKIP = new Set(["flockmod.js"]);
// file -> number of allowlisted blocks it may (and must) have, and the most lines they may span together
const EXPECTED_BLOCKS = {
    "injected.js": { blocks: 1, maxLines: 60 },   // SEMANTIC_COLOURS and the palette data (defaults, presets, exact default shades)
    "chatonly.js": { blocks: 1, maxLines: 3 }      // the mirror guest's starting brush colour (canvas drawing)
};
const files = fs.readdirSync(ext).filter(f => /\.(js|css)$/.test(f) && !SKIP.has(f));

const NAMED = ("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown " +
    "burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod " +
    "darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen " +
    "darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue " +
    "firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew " +
    "hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan " +
    "lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray " +
    "lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid " +
    "mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream " +
    "mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen " +
    "paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown " +
    "royalblue saddlebrown salmon seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen " +
    "steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen").split(" ");
const named = NAMED.join("|");
const PATTERNS = [
    ["hex colour", /#[0-9a-f]{3,8}\b(?![-\w])/gi],
    ["numeric rgb/hsl", /\b(?:rgba?|hsla?)\(\s*[-\d.]/gi],
    // a colour name as a CSS value: after "prop:" on the same declaration, not part of a longer name
    ["named colour in CSS", new RegExp("[\\w-]+\\s*:\\s*[^;{}\"'`]*?(?<![-\\w.$])(?:" + named + ")(?![-\\w(])", "gi")],
    // a colour name as a whole JS string, e.g. "red"
    ["named colour string", new RegExp("([\"'`])(?:" + named + ")\\1", "gi")]
];

// Blank out comments but keep line numbers. Block comments anywhere (CSS lives in JS template strings);
// line comments only in JS, only where "//" is not inside a quoted string or a URL.
function stripComments(text, isJs) {
    text = text.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, " "));
    if (!isJs) return text;
    return text.split("\n").map(line => {
        let quote = null;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = null; continue; }
            if (ch === "\"" || ch === "'") { quote = ch; continue; }
            if (ch === "/" && line[i + 1] === "/" && line[i - 1] !== ":") return line.slice(0, i);
        }
        return line;
    }).join("\n");
}

let failed = 0;
const fail = msg => { console.log("FAIL " + msg); failed++; };
for (const f of files) {
    const raw = fs.readFileSync(path.join(ext, f), "utf8").replace(/\r\n/g, "\n");
    const lines = raw.split("\n");
    // find the allowlisted blocks on the raw text (the markers are comments)
    const allowed = new Set();
    let blocks = 0, blockLines = 0, open = -1;
    lines.forEach((l, i) => {
        if (l.includes("colour-literals-allowed: begin")) { if (open >= 0) fail(`${f}:${i + 1} nested allowlist block`); open = i; blocks++; }
        else if (l.includes("colour-literals-allowed: end")) {
            if (open < 0) fail(`${f}:${i + 1} allowlist end without begin`);
            for (let j = open; j <= i; j++) allowed.add(j);
            blockLines += i - open + 1; open = -1;
        }
    });
    if (open >= 0) fail(`${f}:${open + 1} allowlist block never ends`);
    const exp = EXPECTED_BLOCKS[f] || { blocks: 0, maxLines: 0 };
    if (blocks !== exp.blocks) fail(`${f}: ${blocks} allowlisted block(s), expected ${exp.blocks}`);
    if (blockLines > exp.maxLines) fail(`${f}: allowlisted blocks span ${blockLines} lines, at most ${exp.maxLines} allowed`);

    const clean = stripComments(lines.join("\n"), f.endsWith(".js")).split("\n");
    clean.forEach((line, i) => {
        if (allowed.has(i)) return;
        for (const [what, re] of PATTERNS) {
            re.lastIndex = 0;
            const m = re.exec(line);
            if (m) { fail(`extension/${f}:${i + 1} ${what}: ${line.trim().slice(0, 110)}`); break; }
        }
    });
}
console.log(failed ? failed + " problem(s)" : "PASS no hard-coded colours outside the allowlisted blocks (" + files.join(", ") + ")");
process.exit(failed ? 1 : 0);
