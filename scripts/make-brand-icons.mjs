/**
 * ブランドアイコン（public/images/brand/icon.svg）からサイト用の PNG / WebP 一式を書き出す。
 *
 * 使い方: node scripts/make-brand-icons.mjs（または npm run icons）
 *
 * 出力と作り分けの理由:
 * - public/images/icon.png (512x512) / icon-192.png (192x192):
 *     古いブラウザ向けファビコンおよび manifest の any 用。板の外は透過のまま。
 * - public/images/icon.webp (512x512):
 *     BINGO のフリーマス用。板ごと書き出し、板の外は透過のまま。
 * - public/images/apple-touch-icon.png (180x180):
 *     iOS ホーム画面用。iOS 側が独自の角丸をかけるため、板の角丸を 0 にして
 *     透過を使わず（RGB 3ch）全面を板の色で塗る。
 * - public/images/icon-maskable-512.png (512x512):
 *     Android などの maskable 用。角丸 0・透過なしの全面板の上で、6 粒の輪と音符を
 *     中心 (256, 256) 基準で 0.85 倍に縮める（丸い型で切られても輪が欠けないように）。
 * - public/images/icon-light.webp / icon-dark.webp (96x96):
 *     ヘッダー用（表示 28px に対して高密度画面でも滲まない 96px）。板の外は透過。
 *     暗所版は板・光・陰・落ち影の CSS 変数を暗所の値に替えて作る（6 粒の色は明所のまま）。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC_REL = "public/images/brand/icon.svg";
const SRC_PATH = path.join(ROOT, SRC_REL);

/**
 * viewBox 512x512 を 144 DPI（1024x1024）でラスタライズしてから各サイズへ縮小する。
 * 最大出力（512px）の 2 倍の解像度があるため拡大が起きず、縁のアンチエイリアスも安定する。
 */
const SVG_DENSITY = 144;
const WEBP_QUALITY = 92;
const LIGHT_PLATE = "#f0f0f0";
const MASKABLE_SCALE = 0.85;

/** 暗所版で差し替える CSS 変数（6 粒の --petal-* は明所の既定値のまま）。 */
const DARK_VARS = {
  "--plate": "#2a2d33",
  "--plate-light": "#3f444f",
  "--plate-shade": "#16181d",
  "--petal-shadow": "#0c0e13",
};

/**
 * SVG 内の `var(--name, fallback)` を実色へ展開する。
 * sharp の内部で動く librsvg は CSS カスタムプロパティ（var()）を解釈できないため、
 * 渡す直前の文字列で既定値または overrides の値に置き換える。
 */
function resolveCssVars(svg, overrides = {}) {
  const used = new Set();
  const resolved = svg.replace(
    /var\(\s*(--[a-zA-Z0-9_-]+)\s*,\s*([^)]+?)\s*\)/g,
    (match, name, fallback) => {
      if (!name || !fallback) return match;
      if (Object.hasOwn(overrides, name)) {
        used.add(name);
        return overrides[name];
      }
      return fallback;
    },
  );
  for (const name of Object.keys(overrides)) {
    if (!used.has(name)) {
      throw new Error(`CSS 変数 ${name} が ${SRC_REL} に見つかりません`);
    }
  }
  if (resolved.includes("var(")) {
    throw new Error(`${SRC_REL} に展開できない var() が残っています`);
  }
  return resolved;
}

/** 板の角丸（clipPath と板 rect 4 枚）を 0 にして全面を板で埋める。 */
function makeSquarePlate(svg) {
  if (!svg.includes('rx="112"')) {
    throw new Error(`板の角丸 rx="112" が ${SRC_REL} に見つかりません`);
  }
  return svg.replaceAll('rx="112"', 'rx="0"');
}

/** 音符（#note）と 6 粒の輪を中心 (256, 256) 基準で縮小する。 */
function scaleForeground(svg, scale) {
  const start = svg.indexOf('<g id="note"');
  const end = svg.lastIndexOf("</svg>");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`${SRC_REL} から #note 以降の前景を切り出せません`);
  }
  return (
    svg.slice(0, start) +
    `<g transform="translate(256 256) scale(${scale}) translate(-256 -256)">\n  ` +
    svg.slice(start, end) +
    "  </g>\n" +
    svg.slice(end)
  );
}

/**
 * icon.svg は HTML コメントから始まるため、先頭に XML 宣言を付けて Buffer にする
 * （付けないと libvips が SVG 形式として判別できない）。
 */
function toSvgBuffer(svg) {
  const trimmed = svg.trimStart();
  const xml = trimmed.startsWith("<?xml")
    ? trimmed
    : `<?xml version="1.0" encoding="UTF-8"?>\n${trimmed}`;
  return Buffer.from(xml, "utf8");
}

async function renderIcon({ svg, out, size, format, opaque = false }) {
  let pipeline = sharp(toSvgBuffer(svg), { density: SVG_DENSITY }).resize(size, size);
  if (opaque) {
    pipeline = pipeline.flatten({ background: LIGHT_PLATE });
  }
  if (format === "png") {
    pipeline = pipeline.png();
  } else if (format === "webp") {
    pipeline = pipeline.webp({ quality: WEBP_QUALITY });
  } else {
    throw new Error(`未対応の形式: ${format}`);
  }
  const info = await pipeline.toFile(path.join(ROOT, out));
  console.log(`wrote ${out} (${info.width}x${info.height}, ${info.channels}ch, ${info.size} B)`);
}

const rawSvg = await readFile(SRC_PATH, "utf8");
const lightSvg = resolveCssVars(rawSvg);
const darkSvg = resolveCssVars(rawSvg, DARK_VARS);
const squareSvg = makeSquarePlate(lightSvg);
const maskableSvg = scaleForeground(squareSvg, MASKABLE_SCALE);

const targets = [
  { svg: lightSvg, out: "public/images/icon.png", size: 512, format: "png" },
  { svg: lightSvg, out: "public/images/icon-192.png", size: 192, format: "png" },
  { svg: lightSvg, out: "public/images/icon.webp", size: 512, format: "webp" },
  { svg: squareSvg, out: "public/images/apple-touch-icon.png", size: 180, format: "png", opaque: true },
  { svg: maskableSvg, out: "public/images/icon-maskable-512.png", size: 512, format: "png", opaque: true },
  { svg: lightSvg, out: "public/images/icon-light.webp", size: 96, format: "webp" },
  { svg: darkSvg, out: "public/images/icon-dark.webp", size: 96, format: "webp" },
];

for (const target of targets) {
  await renderIcon(target);
}
