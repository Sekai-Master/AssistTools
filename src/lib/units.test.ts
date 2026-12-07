import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { UNIT_TEXT_LG_VAR, UNIT_TEXT_VAR, unitVars, type UnitKey } from "./units";

const UNITS: UnitKey[] = ["vs", "ln", "mmj", "vbs", "wxs", "n25"];
const css = fs.readFileSync(path.join(__dirname, "..", "index.css"), "utf8");

describe("unitVars", () => {
  it("--unit-color を置く所で、文字用の色と帯の文字色も一緒に置く", () => {
    for (const u of UNITS) {
      expect(Object.keys(unitVars(u)).sort()).toEqual(
        ["--unit-color", "--unit-ink", "--unit-ink-shadow", "--unit-text", "--unit-text-lg"].sort(),
      );
    }
  });

  it("文字用の色の変数は index.css で定義されている（名前の打ち間違いで黙って継承に落ちない）", () => {
    for (const u of UNITS) {
      for (const v of [UNIT_TEXT_VAR[u], UNIT_TEXT_LG_VAR[u]]) {
        const name = /var\((--[\w-]+)\)/.exec(v)?.[1];
        expect(name, v).toBeTruthy();
        expect(css).toMatch(new RegExp(`${name}:\\s*light-dark\\(`));
      }
    }
  });
});

/* ---- コントラストの計算（WCAG 2.x）。docs/porting/design.md の表と同じ式 ---- */
type RGB = [number, number, number];
const hex = (h: string): RGB => {
  const s = h.replace("#", "");
  const f = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)) as RGB;
};
const lin = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const lum = ([r, g, b]: RGB) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a: RGB, b: RGB) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
/** color-mix(in srgb, a p, b) */
const mix = (a: RGB, b: RGB, p: number) => a.map((v, i) => Math.round(v * p + b[i] * (1 - p))) as RGB;
/** light-dark(a, b) またはただの色 → [明所, 暗所] */
const pair = (v: string): [string, string] => {
  const m = /light-dark\(\s*(#[0-9a-f]+)\s*,\s*(#[0-9a-f]+)\s*\)/i.exec(v);
  return m ? [m[1], m[2]] : [v, v];
};
const cssVar = (name: string) => {
  const m = new RegExp(String.raw`${name}:\s*(light-dark\([^)]*\))`).exec(css);
  if (!m) throw new Error(`${name} が index.css に無い`);
  return pair(m[1]);
};
const W: RGB = [255, 255, 255];
const K: RGB = [0, 0, 0];
const BASE = { light: hex("#f0f0f0"), dark: hex("#2a2d33") };

describe("文字用の色（--unit-text / --unit-text-lg）", () => {
  it("明所の地 #f0f0f0 の上で、-text は 4.5:1・-text-lg は 3:1 に届く。暗所は地のユニット色のまま", () => {
    for (const u of UNITS) {
      const [unitL, unitD] = cssVar(`--color-${u}`);
      const [textL, textD] = cssVar(`--color-${u}-text`);
      const [lgL, lgD] = cssVar(`--color-${u}-text-lg`);
      expect(ratio(hex(textL), BASE.light), `${u} text`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(hex(lgL), BASE.light), `${u} text-lg`).toBeGreaterThanOrEqual(3);
      expect(textD).toBe(unitD);
      expect(lgD).toBe(unitD);
      // 足りているユニットは地の色のまま（暗くしすぎない）
      if (ratio(hex(unitL), BASE.light) >= 4.5) expect(textL).toBe(unitL);
      if (ratio(hex(unitL), BASE.light) >= 3) expect(lgL).toBe(unitL);
    }
  });
});

describe("ユニット色の地に載せる文字色（--unit-ink）", () => {
  it("明所・暗所ごとに、白が 4.5:1 に届けば白。届かなければ、暗い文字で 4.5:1 に届くときだけ暗い文字", async () => {
    const { UNIT_TITLE_INK } = await import("./units");
    for (const u of UNITS) {
      const [inkL, inkD] = pair(UNIT_TITLE_INK[u].ink);
      const [unitL, unitD] = cssVar(`--color-${u}`);
      for (const [mode, unitHex, inkHex] of [
        ["light", unitL, inkL],
        ["dark", unitD, inkD],
      ] as const) {
        const c = hex(unitHex);
        // .neu-cta の両端・.neu-selected の両端・平らな地
        const grounds = [mix(c, W, 0.86), mix(c, K, 0.9), mix(c, K, 0.9), mix(c, W, 0.85), c];
        const min = (fg: RGB) => Math.min(...grounds.map((g) => ratio(fg, g)));
        const isWhite = inkHex === "#fff";
        if (min(W) >= 4.5) {
          expect(isWhite, `${u} ${mode}: 白で足りるのに白でない`).toBe(true);
        } else if (!isWhite) {
          expect(min(hex(inkHex)), `${u} ${mode}: 暗い文字でも 4.5:1 に届かない`).toBeGreaterThanOrEqual(4.5);
        } else {
          // 白のままにしてよいのは、いちばん強い暗い文字（黒）でも 4.5:1 に届かないときだけ
          expect(min(K), `${u} ${mode}: 暗い文字にすれば届くのに白のまま`).toBeLessThan(4.5);
        }
      }
    }
  });
});
