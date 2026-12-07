/* global console, document */
// og-card.html を 1200x630 で撮って public/images/og-card.png に書く。使い方は og-card.html の冒頭。
import { chromium } from "playwright-core";
import path from "node:path";

const CHROME = String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`;
const file = "file:///" + path.resolve("og-card.html").replace(/\\/g, "/");
const out = path.resolve("../../public/images/og-card.png");

const b = await chromium.launch({ executablePath: CHROME, args: ["--allow-file-access-from-files"] });
const p = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await p.goto(file);
await p.evaluate(() => document.fonts.ready);
await p.screenshot({ path: out });
await b.close();
console.log("wrote", out);
