// Renders design/die.svg to the PNG icons in icons/, using headless Chrome,
// after setting its background to index.html’s --theme-color.
// Then stamps each icon's URL in index.html and the manifest with a hash of
// its contents (icons/x.png?v=…), so browsers fetch an icon again only when it
// actually changed — favicons otherwise stay cached long after a reload.
// Usage: node dev/make-icons.mjs
// (Chrome's --screenshot can't go below its minimum window size, so this sets
// the exact viewport through the DevTools protocol instead.)
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "design/die.svg");
// The browser-tab favicon gets slightly rounded corners. Home Screen and
// manifest icons stay square: iOS and Android apply their own rounding.
const FAVICON_RADIUS = 80; // of 512
const ICONS = [
  [180, "apple-touch-icon.png", false], // iOS Home Screen
  [32, "favicon-32.png", true],         // browsers without SVG favicons
  [192, "icon-192.png", false],         // web app manifest
  [512, "icon-512.png", false],
];
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9334;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// index.html’s --theme-color is the one place the brand color is set; the
// icon’s background is rewritten to match it before rendering, so die.svg is
// an output for this value (re-exports from Illustrator get corrected here).
const theme = fs.readFileSync(path.join(ROOT, "index.html"), "utf8").match(/--theme-color:\s*(#[0-9a-f]{3,8})\s*;/i)?.[1];
if (!theme) throw new Error("index.html has no hex --theme-color to color the icon with");
const svg = fs.readFileSync(SRC, "utf8");
const bgClass = svg.match(/<rect id="bg"[^>]*\bclass="([^"]+)"/)?.[1];
if (!bgClass) throw new Error('die.svg’s <rect id="bg"> has no class to recolor');
const bgRule = new RegExp(`(\\.${bgClass}\\s*\\{[^}]*?fill:\\s*)[^;}\\s]+`);
if (!bgRule.test(svg)) throw new Error(`die.svg has no fill rule for .${bgClass}`);
const recolored = svg.replace(bgRule, `$1${theme}`);
if (recolored !== svg) { fs.writeFileSync(SRC, recolored); console.log(`design/die.svg background → ${theme}`); }

const square = recolored.replace(/^<\?xml[^>]*>\s*/, "");
const rounded = square.replace(/<rect id="bg"/, `<rect id="bg" rx="${FAVICON_RADIUS}"`);
if (rounded === square) throw new Error('die.svg has no <rect id="bg"> to round');
fs.writeFileSync(path.join(ROOT, "icons/favicon.svg"), rounded);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "icons-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
try {
  let tabs;
  for (let i = 0; i < 50 && !tabs; i++) {
    try { tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); } catch { await sleep(200); }
  }
  const ws = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); pending.get(d.id)?.(d.result); pending.delete(d.id); };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });

  // Transparent page, so the rounded corners come out transparent.
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const [size, name, round] of ICONS) {
    const html = `<style>html,body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${round ? rounded : square}`;
    await send("Page.navigate", { url: "data:text/html;base64," + Buffer.from(html).toString("base64") });
    await sleep(300);
    await send("Emulation.setDeviceMetricsOverride", { width: size, height: size, deviceScaleFactor: 1, mobile: false });
    await sleep(100);
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(ROOT, "icons", name), Buffer.from(data, "base64"));
    console.log(`icons/${name} ${size}×${size}`);
  }
  ws.close();
} finally {
  // Let Chrome finish writing its profile before deleting it.
  const exited = new Promise(r => chrome.once("exit", r));
  chrome.kill();
  await exited;
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}

for (const ref of ["index.html", "manifest.webmanifest"]) {
  const file = path.join(ROOT, ref);
  const text = fs.readFileSync(file, "utf8");
  const stamped = text.replace(/(["(])icons\/([\w.-]+)(?:\?v=[0-9a-f]*)?(?=[")])/g, (match, open, name) => {
    const icon = path.join(ROOT, "icons", name);
    if (!fs.existsSync(icon)) throw new Error(`${ref} points at missing icons/${name}`);
    const v = crypto.createHash("sha256").update(fs.readFileSync(icon)).digest("hex").slice(0, 8);
    return `${open}icons/${name}?v=${v}`;
  });
  if (stamped !== text) { fs.writeFileSync(file, stamped); console.log(`${ref}: icon URLs restamped`); }
}
