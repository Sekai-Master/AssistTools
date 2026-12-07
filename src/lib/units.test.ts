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
