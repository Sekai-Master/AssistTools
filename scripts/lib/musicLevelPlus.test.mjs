import { describe, expect, it } from "vitest";
import { isPlusChart, levelPlusField, levelPlusFields } from "./musicLevelPlus.mjs";

// マスタ（musicDifficulties.json）の行の形。2026-12-13 取得の行そのまま（musicId 2 の MASTER は 29+）
const row = (musicDifficulty, playLevel, isPlus) => ({
  id: 10,
  musicId: 2,
  musicDifficulty,
  playLevel,
  ...(isPlus === undefined ? {} : { isPlus }),
  totalNoteCount: 975,
});

describe("+ の譜面か", () => {
  it("isPlus が true で、レベルが正の数の行だけ", () => {
    expect(isPlusChart(row("master", 29, true))).toBe(true);
    expect(isPlusChart(row("master", 29, false))).toBe(false);
  });

  it("isPlus の欄が無い行は + なし", () => {
    expect(isPlusChart(row("master", 29))).toBe(false);
  });

  it("true 以外の値（文字列・1）は + にしない", () => {
    expect(isPlusChart(row("master", 29, "true"))).toBe(false);
    expect(isPlusChart(row("master", 29, 1))).toBe(false);
  });

  it("レベルが数でない・0 以下の行は + にしない（「+」だけが出るのを防ぐ）", () => {
    expect(isPlusChart(row("master", null, true))).toBe(false);
    expect(isPlusChart(row("master", "29", true))).toBe(false);
    expect(isPlusChart(row("master", 0, true))).toBe(false);
    expect(isPlusChart(row("master", Number.NaN, true))).toBe(false);
  });

  it("行が無い・壊れていても落ちない", () => {
    expect(isPlusChart(undefined)).toBe(false);
    expect(isPlusChart(null)).toBe(false);
  });
});

describe("musicScoreData.json の難易度ごとの欄", () => {
  it("+ の譜面にだけ isPlus を足す。ほかは欄を書かない", () => {
    expect(levelPlusField(row("master", 29, true))).toEqual({ isPlus: true });
    expect(levelPlusField(row("master", 29, false))).toEqual({});
    expect(levelPlusField(row("append", 30))).toEqual({});
    expect(levelPlusField(undefined)).toEqual({});
  });

  it("レベルの数はそのまま（+ は別の欄）", () => {
    const entry = { playLevel: 29, noteCount: 975, ...levelPlusField(row("master", 29, true)) };
    expect(entry.playLevel).toBe(29);
    expect(entry.isPlus).toBe(true);
  });
});

describe("transformedMusics.json の曲ごとの欄", () => {
  it("+ の譜面がある難易度だけ、その難易度の欄を足す", () => {
    const byDifficulty = {
      expert: row("expert", 27, false),
      master: row("master", 31, true),
      append: row("append", 30, true),
    };
    expect(levelPlusFields(byDifficulty)).toEqual({ masterPlus: true, appendPlus: true });
  });

  it("MASTER だけ + なら masterPlus だけ", () => {
    expect(levelPlusFields({ master: row("master", 31, true), append: row("append", 30, false) })).toEqual({
      masterPlus: true,
    });
  });

  it("EXPERT に + が付いた場合も同じ形で持つ", () => {
    expect(levelPlusFields({ expert: row("expert", 28, true) })).toEqual({ expertPlus: true });
  });

  it("EASY〜HARD の + は持たない（transformedMusics.json にレベルの欄が無い）", () => {
    expect(levelPlusFields({ hard: row("hard", 20, true), easy: row("easy", 5, true) })).toEqual({});
  });

  it("+ の譜面が無い曲・難易度の表が無い曲は {}", () => {
    expect(levelPlusFields({ master: row("master", 26, false) })).toEqual({});
    expect(levelPlusFields(undefined)).toEqual({});
  });
});
